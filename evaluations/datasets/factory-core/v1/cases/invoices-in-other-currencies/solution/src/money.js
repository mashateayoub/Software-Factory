import { BookError } from './errors.js';

/** The currencies we can invoice in, and how many decimals each one has. */
const DECIMALS = new Map([
  ['EUR', 2],
  ['USD', 2],
  ['JPY', 0],
  ['KWD', 3],
]);
export const DEFAULT_CURRENCY = 'EUR';

/** 'usd' -> 'USD' */
export function parseCurrency(text) {
  const code = text.toUpperCase();
  if (!DECIMALS.has(code)) throw new BookError(`not a currency we use: ${text} (${[...DECIMALS.keys()].join(', ')})`);
  return code;
}

/** '12.5' -> 1250 for EUR. Works on the text, because 1.15 * 100 is not 115. */
export function parseAmount(text, currency) {
  const decimals = DECIMALS.get(currency);
  const m = /^(\d{1,9})(?:\.(\d+))?$/.exec(text ?? '');
  if (!m) throw new BookError(`not an amount: ${text}`);
  const fraction = m[2] ?? '';
  if (fraction.length > decimals) throw new BookError(`${currency} has ${decimals} decimals: ${text}`);
  return Number(m[1] + fraction.padEnd(decimals, '0'));
}

/** 1250 -> '12.50' for EUR, '1250' for JPY */
export function formatAmount(units, currency) {
  const decimals = DECIMALS.get(currency);
  if (!decimals) return String(units);
  const digits = String(units).padStart(decimals + 1, '0');
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/** 1250 -> '12.50 EUR' */
export const formatMoney = (units, currency) => `${formatAmount(units, currency)} ${currency}`;
