/**
 * Diagnosa cepat PaddleOCR di mesin mana pun.
 *
 * Menampilkan apakah modul rapidocr terdeteksi, lalu menjalankan OCR pada
 * beberapa foto Timemark terakhir di folder storage.
 *
 * Jalankan: npx tsx scripts/check-paddle.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { isPaddleAvailable, paddleRecognize } from '../server/services/ocr/paddle-ocr.js';

async function main(): Promise<void> {
  console.log('Paddle tersedia:', await isPaddleAvailable());

  const storage = path.resolve('storage', 'timemark');
  if (!fs.existsSync(storage)) {
    console.log('Folder storage/timemark belum ada');
    return;
  }

  const files = fs
    .readdirSync(storage)
    .filter((file) => /\.(jpg|jpeg|png)$/i.test(file) && !/thumb/i.test(file))
    .sort()
    .slice(-3);

  console.log('uji', files.length, 'foto terbaru');
  for (const file of files) {
    const started = Date.now();
    try {
      const result = await paddleRecognize(path.join(storage, file));
      console.log(
        [
          file.slice(0, 24),
          'conf ' + Math.round(result.confidence),
          (Date.now() - started) + 'ms'
        ].join(' | ')
      );
      console.log('  teks:', result.text.replace(/\n/g, ' | ').slice(0, 160));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.log(file, 'GAGAL:', message.slice(0, 160));
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
