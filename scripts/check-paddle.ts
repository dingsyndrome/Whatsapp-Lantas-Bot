import { isPaddleAvailable, paddleRecognize } from '../server/services/ocr/paddle-ocr.js';
import fs from 'node:fs';
import path from 'node:path';

console.log('Paddle tersedia:', await isPaddleAvailable());

const storage = 'C:\\sigap\\storage';
const files = fs.existsSync(storage)
  ? fs.readdirSync(storage, { recursive: true }).filter((f) => typeof f === 'string' && /\.(jpg|jpeg|png)$/i.test(f)).slice(0, 2)
  : [];
console.log('contoh file:', files.length);
for (const rel of files) {
  const full = path.join(storage, rel);
  const started = Date.now();
  try {
    const result = await paddleRecognize(full);
    console.log(rel, '| conf:', Math.round(result.confidence), '| ms:', Date.now() - started);
    console.log('  teks:', result.text.replace(/\n/g, ' | ').slice(0, 160));
  } catch (error) {
    console.log(rel, '| gagal:', error.message);
  }
}
process.exit(0);
