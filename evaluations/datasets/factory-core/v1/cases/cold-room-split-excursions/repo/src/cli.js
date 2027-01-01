import { readFileSync } from 'node:fs';
import { parseLog } from './readings.js';
import { report } from './report.js';

const [file, flag, value] = process.argv.slice(2);
if (!file || (flag && (flag !== '--limit' || !Number.isFinite(Number(value ?? NaN))))) {
  console.error('usage: node src/cli.js <log> [--limit <celsius>]');
  process.exit(2);
}
try {
  console.log(report(parseLog(readFileSync(file, 'utf8')), flag ? Number(value) : 5));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
