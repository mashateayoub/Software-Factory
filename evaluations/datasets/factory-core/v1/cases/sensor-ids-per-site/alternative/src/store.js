import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/**
 * One JSON file. The site "main" is where it always was, at the top; the other sites look the same, below `sites`:
 * { "version": 1, "devices": { "t-01": { name, unit, min, max } }, "readings": { "t-01": [{ at, value }] },
 *   "sites": { "north": { "devices": {}, "readings": {} } } }
 */
export function load(file) {
  if (!existsSync(file)) return { version: 1, devices: {}, readings: {}, sites: {} };
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (data.version !== 1) throw new Error(`${file} has version ${data.version}, which this program does not know`);
  return { sites: {}, ...data };
}

export function save(file, data) {
  writeFileSync(`${file}.new`, JSON.stringify(data));
  renameSync(`${file}.new`, file);
}
