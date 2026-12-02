/**
 * Terapkan ulang klasifikasi kategori Turjawali memakai aturan terbaru.
 *
 * Berguna setelah aturan pelonggaran kata kunci OCR diubah: foto lama yang
 * terlanjur masuk LAINNYA bisa diperbaiki tanpa memproses ulang gambar, karena
 * teks OCR dan alamatnya sudah tersimpan di database.
 *
 * Foto tanpa watermark (tanpa tanggal, satuan, dan alamat) sengaja dilewati
 * agar tetap Lainnya sesuai aturan klasifikasi awal.
 *
 * Jalankan: npx tsx scripts/reclassify-categories.ts [--apply]
 */
import { prisma } from '../server/lib/prisma.js';
import { classifyTurjawaliActivity } from '../server/services/ocr/turjawali-matcher.js';

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');

  const rows = await prisma.timemarkPhoto.findMany({
    where: {
      status: { not: 'archived' },
      turjawaliType: 'LAINNYA'
    },
    select: {
      id: true,
      turjawaliType: true,
      senderName: true,
      createdAt: true,
      caption: true,
      timeText: true,
      capturedAt: true,
      address: true,
      village: true,
      district: true,
      regency: true,
      province: true,
      latitude: true,
      longitude: true,
      unitName: true,
      rawText: true
    }
  });

  const candidates = rows.filter(
    (row) => Boolean(row.capturedAt) || Boolean(row.unitName) || Boolean(row.address)
  );

  const updates: Array<{ id: string; from: string; to: string; sender: string }> = [];
  for (const row of candidates) {
    const result = classifyTurjawaliActivity({
      caption: row.caption,
      ocr: {
        timeText: row.timeText,
        capturedAt: row.capturedAt,
        address: row.address,
        village: row.village,
        district: row.district,
        regency: row.regency,
        province: row.province,
        latitude: row.latitude,
        longitude: row.longitude,
        unitName: row.unitName,
        rawText: row.rawText
      }
    });
    if (result.type !== 'LAINNYA' && result.type !== row.turjawaliType) {
      updates.push({ id: row.id, from: row.turjawaliType, to: result.type, sender: row.senderName });
    }
  }

  console.log(`Foto LAINNYA diperiksa: ${rows.length}`);
  console.log(`Kandidat berkategori baru: ${updates.length} (apply: ${apply})`);

  const counts = new Map<string, number>();
  for (const item of updates) counts.set(item.to, (counts.get(item.to) ?? 0) + 1);
  for (const [type, count] of counts) console.log(`  ${type}: ${count}`);

  for (const item of updates.slice(0, 15)) {
    console.log(`  ${item.sender} | ${item.from} -> ${item.to}`);
  }

  if (!apply || updates.length === 0) return;

  for (const item of updates) {
    await prisma.timemarkPhoto.update({
      where: { id: item.id },
      data: {
        turjawaliType: item.to,
        matchNotes: `Kategori ${item.to} ditetapkan dari kata kunci OCR (tanpa Sprin).`
      }
    });
  }
  console.log(`Selesai: ${updates.length} foto diperbarui`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
