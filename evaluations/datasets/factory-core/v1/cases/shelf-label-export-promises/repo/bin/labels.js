#!/usr/bin/env node
import { exportLabels } from '../src/index.js';

const args = process.argv.slice(2);
const skipMissing = args.includes('--skip-missing');
const [dir, outFile, ...skus] = args.filter((a) => a !== '--skip-missing');

if (!skus.length) {
  console.error('usage: labels <items folder> <output file> <stock number...> [--skip-missing]');
  process.exit(2);
}

exportLabels(dir, skus, outFile, { skipMissing }, function (err, result) {
  if (err) {
    console.error(`labels: ${err.message}`);
    process.exit(1);
  }
  for (const sku of result.missing) console.error(`left out: ${sku}`);
  console.log(`${result.labels} labels written`);
});
