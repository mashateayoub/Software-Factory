import { InvalidError } from './errors.js';

export function checkId(id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9.:-]{0,39}$/.test(id)) throw new InvalidError(`not a device id: ${id}`);
  return id;
}

export const MAIN = 'main';

export function checkSite(site) {
  if (typeof site !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(site)) throw new InvalidError(`not a site name: ${site}`);
  return site;
}

export function checkSettings(body) {
  const { name, unit, min, max } = body ?? {};
  if (typeof name !== 'string' || !name.trim()) throw new InvalidError('name is needed');
  if (unit !== 'C' && unit !== 'F') throw new InvalidError('unit is C or F');
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max)
    throw new InvalidError('min and max are numbers, and min is not above max');
  return { name: name.trim(), unit, min, max };
}

export function checkReading(body) {
  const { at, value } = body ?? {};
  if (typeof at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(at) || Number.isNaN(Date.parse(at)))
    throw new InvalidError(`not a time like 2026-05-04T10:00:00Z: ${at}`);
  if (!Number.isFinite(value)) throw new InvalidError('value is a number');
  return { at, value };
}
