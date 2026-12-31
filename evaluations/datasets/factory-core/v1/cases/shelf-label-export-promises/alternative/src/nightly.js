import { promises as fs } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { callbackify } from 'node:util';
import { exportLabels } from './exporter.js';

function check(configFile) {
  if (typeof configFile !== 'string') throw new TypeError('configFile must be a text');
}

async function run(configFile) {
  check(configFile);
  const at = (path) => resolve(dirname(configFile), path);
  const jobs = JSON.parse(await fs.readFile(configFile, 'utf8')).exports;
  return jobs.reduce(
    async (before, job) => {
      const report = await before;
      return exportLabels(at(job.items), job.skus, at(job.out), { skipMissing: job.skipMissing }).then(
        () => ({ ...report, ok: [...report.ok, job.name] }),
        (err) => ({ ...report, failed: [...report.failed, { name: job.name, code: err.code }] }),
      );
    },
    Promise.resolve({ ok: [], failed: [] }),
  );
}

/** The file: { "exports": [{ "name", "items", "skus", "out", "skipMissing" }] }; paths are relative to the file. */
export function runNightly(configFile, callback) {
  if (!callback) return run(configFile);
  check(configFile);
  callbackify(run)(configFile, callback);
}
