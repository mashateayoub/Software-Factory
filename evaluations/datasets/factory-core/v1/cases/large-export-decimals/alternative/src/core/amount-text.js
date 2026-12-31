import { decimalsOf } from './money.js';

/** Places the point by moving digits, so no amount is ever divided. */
export function amountText(amount, currency) {
  const decimals = decimalsOf(currency);
  const digits = String(Math.abs(amount)).padStart(decimals + 1, '0');
  const cut = digits.length - decimals;
  return (amount < 0 ? '-' : '') + digits.slice(0, cut) + (decimals ? `.${digits.slice(cut)}` : '');
}

/** Column function for records with a `currency`. */
export const amountOf = (field) => (record) => amountText(record[field], record.currency);
