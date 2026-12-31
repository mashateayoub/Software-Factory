import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/**
 * One JSON file, with the devices and their readings by device id:
 * { "version": 1, "devices": { "t-01": { name, unit, min, max } }, "readings": { "t-01": [{ at, value }] } }
 */
export function load(file) {
  if (!existsSync(file)) return { version: 1, devices: {}, readings: {} };
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (data.version !== 1) throw new Error(`${file} has version ${data.version}, which this program does not know`);
  return data;
}

export function save(file, data) {
  writeFileSync(`${file}.new`, JSON.stringify(data));
  renameSync(`${file}.new`, file);
}
