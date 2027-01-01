import { readFileSync } from 'node:fs';
import { isDate } from './dates.js';

export class LedgerError extends Error {}

const TYPES = ['invoice', 'payment', 'credit'];

/** Checks the entries of an export and returns them. */
export function parseLedger(data) {
  if (!Array.isArray(data?.entries)) throw new LedgerError('the file has no list of entries');
  const numbers = new Set();
  data.entries.forEach((entry, i) => {
    const wrong = (what) => {
      throw new LedgerError(`entry ${i + 1}: ${what}`);
    };
    if (!TYPES.includes(entry.type)) wrong(`unknown type ${entry.type}`);
    if (typeof entry.number !== 'string' || !entry.number) wrong('no number');
    if (numbers.has(entry.number)) wrong(`${entry.number} occurs twice`);
    numbers.add(entry.number);
    if (typeof entry.customer !== 'string' || !entry.customer) wrong('no customer');
    if (!Number.isSafeInteger(entry.cents) || entry.cents <= 0) wrong('cents is not a positive whole number');
    if (!isDate(entry.date)) wrong('date is not a date');
    if (entry.type === 'invoice' && !isDate(entry.due)) wrong('due is not a date');
  });
  return data.entries;
}

export function readLedger(path) {
  let data;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new LedgerError(`cannot read ${path}: ${error.message}`);
  }
  return parseLedger(data);
}
