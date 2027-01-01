import { readFile } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { exportLabels } from './exporter.js';

/** The file: { "exports": [{ "name", "items", "skus", "out", "skipMissing" }] }; paths are relative to the file. */
export function runNightly(configFile, callback) {
  if (typeof configFile !== 'string') throw new TypeError('configFile must be a text');
  if (typeof callback !== 'function') throw new TypeError('callback must be a function');
  readFile(configFile, 'utf8', function (err, text) {
    if (err) return callback(err);
    let config;
    try {
      config = JSON.parse(text);
    } catch (e) {
      return callback(e);
    }
    const base = dirname(configFile);
    const report = { ok: [], failed: [] };
    let i = 0;
    (function nextExport() {
      if (i === config.exports.length) return callback(null, report);
      const job = config.exports[i++];
      exportLabels(
        resolve(base, job.items),
        job.skus,
        resolve(base, job.out),
        { skipMissing: job.skipMissing },
        function (err) {
          if (err) report.failed.push({ name: job.name, code: err.code });
          else report.ok.push(job.name);
          nextExport();
        },
      );
    })();
  });
}
