import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import Tesseract from 'tesseract.js';
import PQueue from 'p-queue';
import sharp from 'sharp';
import { paths } from '../../config.js';
import { getBotConfig } from '../settings.js';
import { logger } from '../../lib/logger.js';
import { extractTimemarkWithAi } from '../ai/client.js';
import { isPaddleAvailable, paddleRecognizeWithCrop } from './paddle-ocr.js';
import {
  mergeTimemarkExtractions,
  parseTimemarkText,
  type TimemarkExtraction
} from './timemark-parser.js';

export interface TimemarkOcrResult {
  extraction: TimemarkExtraction;
  ocrText: string;
  engineConfidence: number;
  aiUsed: boolean;
}

const ocrQueue = new PQueue({ concurrency: 1 });
let workerPromise: Promise<Tesseract.Worker> | null = null;

async function getWorker(): Promise<Tesseract.Worker> {
  if (!workerPromise) {
    const cachePath = paths.tessdata;
    await fs.mkdir(cachePath, { recursive: true });
    workerPromise = Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
      cachePath,
      logger: (message) => {
        if (message.status === 'recognizing text' && Math.round(message.progress * 100) % 25 === 0) {
          logger.debug({ progress: Math.round(message.progress * 100) }, 'OCR progress');
        }
      },
      errorHandler: (error) => logger.warn({ err: error }, 'Tesseract worker error')
    }).then(async (worker) => {
      await worker.setParameters({
        tessedit_pageseg_mode: Tesseract.PSM.SPARSE_TEXT,
        preserve_interword_spaces: '1',
        user_defined_dpi: '300'
      });
      return worker;
    });
    workerPromise.catch((error) => {
      logger.error({ err: error }, 'Failed to initialize Tesseract worker');
      workerPromise = null;
    });
  }
  return workerPromise;
}

export async function terminateOcrWorker(): Promise<void> {
  if (!workerPromise) return;
  try {
    const worker = await workerPromise;
    await worker.terminate();
  } catch {
    // Worker may already be terminated.
  } finally {
    workerPromise = null;
  }
}

type PreprocessVariant = 'enhanced' | 'threshold' | 'watermark';

/** Bobot seberapa lengkap hasil ekstraksi, dipakai memilih pass OCR terbaik. */
function scoreExtraction(extraction: TimemarkExtraction): number {
  let score = 0;
  if (extraction.timeText) score += 30;
  if (extraction.capturedAt) score += 25;
  if (extraction.address) score += 15;
  if (extraction.unitName) score += 15;
  if (extraction.latitude !== null && extraction.longitude !== null) score += 15;
  return score + Math.round(extraction.confidence / 10);
}

async function preprocess(filePath: string, variant: PreprocessVariant): Promise<string> {
  await fs.mkdir(paths.timemark, { recursive: true });
  const target = path.join(paths.timemark, `.ocr-${randomUUID()}.png`);

  if (variant === 'watermark') {
    // Watermark Timemark berupa teks putih besar di sisi kiri foto yang terang.
    // Crop area itu, naikkan kontras, lalu ambang tinggi agar hanya teks putih
    // yang tersisa.
    const meta = await sharp(filePath).metadata();
    const width = meta.width ?? 1600;
    const height = meta.height ?? 1200;
    const cropWidth = Math.max(200, Math.round(width * 0.62));

    await sharp(filePath)
      .rotate()
      .extract({ left: 0, top: 0, width: cropWidth, height })
      .grayscale()
      .normalize()
      .threshold(190)
      .resize({ width: 1500 })
      .png({ compressionLevel: 6 })
      .toFile(target);
    return target;
  }

  let pipeline = sharp(filePath)
    .rotate()
    .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
    .grayscale()
    .normalize()
    .sharpen({ sigma: 1.1 });

  if (variant === 'threshold') {
    pipeline = pipeline.threshold(155);
  }

  await pipeline.png({ compressionLevel: 6 }).toFile(target);
  return target;
}

async function recognize(
  filePath: string,
  variant: PreprocessVariant
): Promise<{ text: string; confidence: number }> {
  const worker = await getWorker();
  const processed = await preprocess(filePath, variant);
  try {
    const result = await ocrQueue.add(() =>
      Promise.race([
        worker.recognize(processed),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('OCR timeout setelah 120 detik')), 120_000)
        )
      ])
    );
    return {
      text: result.data.text ?? '',
      confidence: Number(result.data.confidence ?? 0)
    };
  } finally {
    await fs.unlink(processed).catch(() => undefined);
  }
}

function aiExtraction(
  raw: Record<string, unknown>,
  rawText: string
): TimemarkExtraction | null {
  const text = (key: string): string | null => {
    const value = raw[key];
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  };
  const number = (key: string): number | null => {
    const value = raw[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      const parsed = Number(value.replace(',', '.'));
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  };

  const dateValue = text('date') ?? text('dateText');
  let dateForParser = dateValue;
  const iso = dateValue?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) dateForParser = `${iso[3]}/${iso[2]}/${iso[1]}`;

  const synthetic = [
    text('time'),
    dateForParser,
    text('address'),
    text('village'),
    text('district'),
    text('regency'),
    text('province'),
    text('unit'),
    text('coordinateText')
  ]
    .filter(Boolean)
    .join('\n');

  if (!synthetic) return null;
  const base = parseTimemarkText(synthetic, Number(raw.confidence ?? 82), { minConfidence: 0 });
  return {
    ...base,
    timeText: text('time') ?? base.timeText,
    dateText: dateValue ?? base.dateText,
    address: text('address') ?? base.address,
    village: text('village') ?? base.village,
    district: text('district') ?? base.district,
    regency: text('regency') ?? base.regency,
    province: text('province') ?? base.province,
    unitName: text('unit') ?? base.unitName,
    coordinateText: text('coordinateText') ?? base.coordinateText,
    latitude: number('latitude') ?? base.latitude,
    longitude: number('longitude') ?? base.longitude,
    rawText,
    confidence: Math.max(base.confidence, Math.round(Number(raw.confidence ?? 82)))
  };
}

/**
 * Lapis 1: baca ulang area jam/tanggal (kiri-bawah) dengan crop + upscale.
 *
 * Angka watermark putih besar sering kehilangan digit "1" saat OCR membaca
 * seluruh foto (14:29 terbaca 04:09). Crop yang diperbesar 3x lalu di-threshold
 * mengembalikan ketebalan garis angka tersebut.
 */
async function readWatermarkRegion(
  filePath: string
): Promise<{ text: string; confidence: number } | null> {
  try {
    const meta = await sharp(filePath).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (!width || !height) return null;

    const crop = {
      left: 0,
      top: Math.round(height * 0.5),
      width: Math.round(width * 0.62),
      height: Math.round(height * 0.3)
    };

    const buffer = await sharp(filePath)
      .extract(crop)
      .grayscale()
      .resize({ width: Math.round(crop.width * 3), kernel: 'lanczos3' })
      .normalize()
      .sharpen()
      .png()
      .toBuffer();

    const tmpPath = path.join(os.tmpdir(), `sigap-jam-${randomUUID()}.png`);
    await fs.writeFile(tmpPath, buffer);
    try {
      const result = await recognize(tmpPath, 'threshold');
      return { text: result.text, confidence: result.confidence };
    } finally {
      await fs.unlink(tmpPath).catch(() => undefined);
    }
  } catch (error) {
    logger.warn({ err: error }, 'OCR area jam gagal');
    return null;
  }
}

export async function extractTimemarkFromFile(filePath: string): Promise<TimemarkOcrResult> {
  const bot = await getBotConfig();
  const minConfidence = bot.minOcrConfidence;
  let ocrText = '';
  let engineConfidence = 0;
  let firstError: unknown = null;

  // Mesin utama: PaddleOCR (PP-OCR via ONNX). Tesseract hanya cadangan.
  try {
    if (await isPaddleAvailable()) {
      const paddle = await paddleRecognizeWithCrop(filePath);
      if (paddle.text.trim().length > 0) {
        ocrText = paddle.text;
        engineConfidence = paddle.confidence;
        logger.debug({ confidence: paddle.confidence, lines: paddle.lines.length }, 'PaddleOCR selesai');
      }
    }
  } catch (error) {
    logger.warn({ err: error }, 'PaddleOCR gagal, memakai Tesseract');
  }

  try {
    if (!ocrText) {
      const first = await recognize(filePath, 'enhanced');
      ocrText = first.text;
      engineConfidence = first.confidence;
    }
  } catch (error) {
    firstError = error;
    logger.warn({ err: error }, 'Primary OCR pass failed');
  }

  let extraction = parseTimemarkText(ocrText, engineConfidence, { minConfidence });

  // Bila PaddleOCR sudah membaca jam, tanggal, dan satuan/alamat, pass Tesseract
  // berikutnya hanya membuang waktu (tiap pass 4-6 detik di VPS).
  const paddleComplete =
    Boolean(extraction.timeText) &&
    Boolean(extraction.capturedAt) &&
    Boolean(extraction.unitName || extraction.address) &&
    extraction.confidence >= minConfidence;

  const criticalMissing =
    !extraction.timeText ||
    !extraction.capturedAt ||
    extraction.latitude === null ||
    !extraction.unitName ||
    extraction.confidence < Math.max(72, minConfidence);

  if (criticalMissing && !paddleComplete) {
    try {
      const second = await recognize(filePath, 'threshold');
      if (second.text.length > ocrText.length && second.confidence >= engineConfidence * 0.75) {
        ocrText = second.text;
        engineConfidence = second.confidence;
        extraction = parseTimemarkText(ocrText, engineConfidence, { minConfidence });
      }
    } catch (error) {
      logger.warn({ err: error }, 'Secondary OCR pass failed');
    }
  }

  // Pass ketiga: watermark putih besar di sisi kiri foto terang.
  const stillMissing =
    !extraction.timeText || !extraction.capturedAt || !extraction.unitName;
  if (stillMissing && !paddleComplete) {
    try {
      const third = await recognize(filePath, 'watermark');
      if (third.text.trim().length > 0) {
        const watermarkExtraction = parseTimemarkText(third.text, third.confidence, {
          minConfidence
        });
        const gained = scoreExtraction(watermarkExtraction) > scoreExtraction(extraction);
        if (gained) {
          extraction = watermarkExtraction;
          ocrText = `${ocrText}\n${third.text}`.trim();
          engineConfidence = Math.max(engineConfidence, third.confidence);
        }
      }
    } catch (error) {
      logger.warn({ err: error }, 'Watermark OCR pass failed');
    }
  }

  // Lapis 1: crop area jam (kiri-bawah) — menyelamatkan digit "1" yang hilang
  // dan jam yang tidak terbaca sama sekali pada foto watermark putih besar.
  const region = paddleComplete ? null : await readWatermarkRegion(filePath);
  if (region && region.text.trim().length > 0) {
    const regionExtraction = parseTimemarkText(region.text, region.confidence, {
      minConfidence
    });
    const fullHour = Number((extraction.timeText ?? '').slice(0, 2));
    const regionHour = Number((regionExtraction.timeText ?? '').slice(0, 2));
    const fullTimeImplausible =
      Boolean(extraction.timeText) && fullHour >= 0 && fullHour < 5 && regionHour >= 5;
    const regionBetter =
      regionExtraction.timeText &&
      (!extraction.timeText ||
        fullTimeImplausible ||
        region.confidence >= extraction.confidence + 5);

    if (regionBetter) {
      logger.info(
        {
          jamLama: extraction.timeText,
          jamBaru: regionExtraction.timeText,
          confidence: region.confidence
        },
        'Jam dikoreksi dari crop area watermark'
      );
      extraction = {
        ...extraction,
        timeText: regionExtraction.timeText,
        capturedAt: regionExtraction.capturedAt ?? extraction.capturedAt,
        dateText: regionExtraction.dateText ?? extraction.dateText,
        confidence: Math.max(extraction.confidence, region.confidence)
      };
      ocrText = `${ocrText}\n${region.text}`.trim();
      engineConfidence = Math.max(engineConfidence, region.confidence);
    }
  }

  let aiUsed = false;
  const lowConfidence = extraction.confidence < minConfidence;
  if (bot.aiEnabled && (criticalMissing || lowConfidence || !ocrText)) {
    if (!bot.aiApiKey) {
      logger.info(
        { confidence: extraction.confidence, threshold: minConfidence },
        'AI vision dilewati: API key belum diisi'
      );
    } else {
      try {
        // Kirim crop area watermark (kiri-bawah) ke AI: lebih fokus, lebih murah,
        // dan menghindari AI "menebak" dari latar foto yang ramai.
        const meta = await sharp(filePath).metadata();
        const width = meta.width ?? 0;
        const height = meta.height ?? 0;
        const top = Math.round(height * 0.45);
        let pipeline = sharp(filePath).rotate();
        if (width > 0 && height > top + 10) {
          pipeline = pipeline.extract({
            left: 0,
            top,
            width: Math.round(width * 0.66),
            height: height - top
          });
        }
        const image = await pipeline
          .resize({ width: 1400, withoutEnlargement: false })
          .jpeg({ quality: 90 })
          .toBuffer();
        const aiRaw = await extractTimemarkWithAi(
          {
            enabled: true,
            baseUrl: bot.aiBaseUrl,
            apiKey: bot.aiApiKey,
            model: bot.aiModel
          },
          bot.timemarkPrompt,
          image.toString('base64'),
          'image/jpeg'
        );
        if (aiRaw) {
          const fallback = aiExtraction(aiRaw, ocrText);
          if (fallback) {
            extraction = mergeTimemarkExtractions(extraction, fallback);
            extraction.confidence = Math.max(
              extraction.confidence,
              Math.round(Number(aiRaw.confidence ?? 84))
            );
            aiUsed = true;
          }
        }
      } catch (error) {
        logger.warn({ err: error }, 'AI vision extraction failed');
      }
    }
  }

  if (!ocrText && !aiUsed) {
    throw new Error(
      `OCR gagal membaca gambar${firstError instanceof Error ? `: ${firstError.message}` : '.'}`
    );
  }

// Pastikan capturedAt memakai JAM watermark, bukan tengah hari hasil merge AI
  // (AI sering mengembalikan tanggal saja sehingga jamnya hilang -> 12:00).
  if (extraction.timeText && extraction.capturedAt) {
    const [hh, mm] = extraction.timeText.split(':').map(Number);
    if (Number.isFinite(hh) && Number.isFinite(mm)) {
      const base = new Date(extraction.capturedAt);
      const withTime = new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate(),
        hh,
        mm,
        0,
        0
      );
      extraction.capturedAt = withTime;
    }
  }

  extraction.rawText = ocrText;
  return { extraction, ocrText, engineConfidence, aiUsed };
}
