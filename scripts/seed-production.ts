/**
 * Seed database produksi SIGAP.
 *
 * Berbeda dengan prisma/seed.ts (data demo untuk pengembangan), skrip ini hanya
 * menyiapkan konfigurasi minimum yang dibutuhkan bot produksi:
 *  1. BotConfig (driver WhatsApp, prompt, kata kunci Turjawali, ambang OCR)
 *  2. Fungsi kepolisian default untuk notifikasi Sprin
 *  3. Baris WhatsAppSession runtime
 *  4. Roster personel dari file Excel (opsional, lewat argumen)
 *
 * Jalankan:
 *   npx tsx scripts/seed-production.ts
 *   npx tsx scripts/seed-production.ts "C:\\path\\DATA_PERSONIL.xlsx"
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '../server/lib/prisma.js';
import { ensureRuntimeDirectories } from '../server/config.js';
import { importPersonnelRoster } from '../server/services/personnel-service.js';
import {
  DEFAULT_AUTO_REPLY,
  DEFAULT_DOCUMENT_PROMPT,
  DEFAULT_SPRIN_NOTIFY_TEMPLATE,
  DEFAULT_TIMEMARK_PROMPT,
  DEFAULT_TURJAWALI_KEYWORDS
} from '../shared/types.js';

ensureRuntimeDirectories();

await prisma.botConfig.upsert({
  where: { id: 'singleton' },
  create: {
    id: 'singleton',
    botName: 'SIGAP Command Center',
    waDriver: 'baileys',
    autoReplyEnabled: true,
    autoReplyTemplate: DEFAULT_AUTO_REPLY,
    timemarkPrompt: DEFAULT_TIMEMARK_PROMPT,
    documentPrompt: DEFAULT_DOCUMENT_PROMPT,
    aiEnabled: false,
    aiBaseUrl: 'https://api.deepseek.com',
    aiModel: 'deepseek-v4-flash-vision-exp',
    scheduleEnabled: false,
    scheduleTime: '21:00',
    scheduleTimezone: 'Asia/Jakarta',
    minOcrConfidence: 35,
    turjawaliMatchingEnabled: true,
    turjawaliKeywords: JSON.stringify(DEFAULT_TURJAWALI_KEYWORDS),
    gaturMorningStart: '06:00',
    gaturMorningEnd: '08:00',
    gaturEveningStart: '16:00',
    gaturEveningEnd: '17:30',
    patrolNightStart: '21:00',
    patrolNightEnd: '04:00',
    matchTimeToleranceMinutes: 60,
    matchLocationRadiusMeters: 500,
    sprinNotifyMode: 'review',
    sprinNotifyDefaultFunctions: JSON.stringify(['SATLANTAS']),
    sprinNotifyExcludePerwira: true,
    sprinNotifyTemplate: DEFAULT_SPRIN_NOTIFY_TEMPLATE
  },
  update: {
    waDriver: 'baileys',
    turjawaliMatchingEnabled: true,
    turjawaliKeywords: JSON.stringify(DEFAULT_TURJAWALI_KEYWORDS),
    sprinNotifyExcludePerwira: true
  }
});
console.log('BotConfig siap (driver baileys)');

await prisma.notificationFunction.upsert({
  where: { code: 'SATLANTAS' },
  create: {
    code: 'SATLANTAS',
    name: 'Satlantas',
    keywords: JSON.stringify([
      'SATLANTAS',
      'TURJAGWALI',
      'REGIDENT',
      'KAMSEL',
      'GAKKUM',
      'PATWAL',
      'PENYULUHAN',
      'DIKMAS'
    ]),
    excludePerwira: true,
    active: true,
    sortOrder: 10
  },
  update: {
    keywords: JSON.stringify([
      'SATLANTAS',
      'TURJAGWALI',
      'REGIDENT',
      'KAMSEL',
      'GAKKUM',
      'PATWAL',
      'PENYULUHAN',
      'DIKMAS'
    ])
  }
});
console.log('Fungsi notifikasi SATLANTAS siap');

await prisma.whatsAppSession.upsert({
  where: { id: 'runtime' },
  create: { id: 'runtime', status: 'disconnected', driver: 'baileys' },
  update: { status: 'disconnected', driver: 'baileys', lastError: null, phone: null, pushName: null }
});
console.log('WhatsAppSession runtime siap');

const rosterPath = process.argv[2];
if (rosterPath) {
  const absolute = path.resolve(rosterPath);
  const buffer = await fs.readFile(absolute);
  const result = await importPersonnelRoster({
    buffer,
    filename: path.basename(absolute),
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    mode: 'replace'
  });
  console.log(
    `Roster diimpor: ${result.imported} personel (${result.counts.perwira} perwira, ${result.counts.anggota} anggota)`
  );
} else {
  console.log('Roster dilewati (tidak ada argumen file Excel)');
}

await prisma.$disconnect();
