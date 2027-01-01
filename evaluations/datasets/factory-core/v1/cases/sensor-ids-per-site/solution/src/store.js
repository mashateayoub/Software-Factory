import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { MAIN } from './model.js';

/**
 * One JSON file with a list of devices, each with its readings:
 * { "version": 2, "devices": [{ site, id, name, unit, min, max, "readings": [{ at, value }] }] }
 */
export function load(file) {
  if (!existsSync(file)) return [];
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (data.version === 1) return fromVersion1(data);
  if (data.version !== 2) throw new Error(`${file} has version ${data.version}, which this program does not know`);
  return data.devices;
}

/** Version 1 had one site, and two objects with the device ids as keys. */
const fromVersion1 = ({ devices, readings }) =>
  Object.entries(devices).map(([id, settings]) => ({ site: MAIN, id, ...settings, readings: readings[id] ?? [] }));

export function save(file, devices) {
  writeFileSync(`${file}.new`, JSON.stringify({ version: 2, devices }));
  renameSync(`${file}.new`, file);
}
