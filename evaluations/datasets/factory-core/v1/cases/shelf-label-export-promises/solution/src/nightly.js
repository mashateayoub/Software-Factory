import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { promiseOrCallback } from './callback.js';
import { exportLabels } from './exporter.js';

async function runExports(configFile) {
  const config = JSON.parse(await readFile(configFile, 'utf8'));
  const base = dirname(configFile);
  const report = { ok: [], failed: [] };
  for (const { name, items, skus, out, skipMissing } of config.exports) {
    try {
      await exportLabels(resolve(base, items), skus, resolve(base, out), { skipMissing });
      report.ok.push(name);
    } catch (err) {
      report.failed.push({ name, code: err.code });
    }
  }
  return report;
}

/** The file: { "exports": [{ "name", "items", "skus", "out", "skipMissing" }] }; paths are relative to the file. */
export function runNightly(configFile, callback) {
  const check = () => {
    if (typeof configFile !== 'string') throw new TypeError('configFile must be a text');
  };
  return promiseOrCallback(callback, check, () => runExports(configFile));
}
