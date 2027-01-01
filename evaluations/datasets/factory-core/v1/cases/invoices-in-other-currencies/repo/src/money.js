import { BookError } from './errors.js';

/** '12.5' -> 1250. Works on the text, because 1.15 * 100 is not 115. */
export function parseAmount(text) {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text ?? '');
  if (!m) throw new BookError(`not an amount: ${text}`);
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

/** 1250 -> '12.50' */
export function formatAmount(cents) {
  const digits = String(cents).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** 1250 -> '12.50 EUR' */
export const formatMoney = (cents) => `${formatAmount(cents)} EUR`;
