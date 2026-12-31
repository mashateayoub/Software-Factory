import { readFileSync } from 'node:fs';
import { EXPORTS, exportCsv } from './exports.js';

const [name, file] = process.argv.slice(2);
if (!name || !file) {
  console.error(`usage: node src/cli.js <export> <rows.json>\nexports: ${Object.keys(EXPORTS).join(', ')}`);
  process.exitCode = 2;
} else process.stdout.write(exportCsv(name, JSON.parse(readFileSync(file, 'utf8'))));
