import { BookError } from './errors.js';

/** How many of the smallest unit make one: 100 cents are one euro. */
const UNITS = Object.freeze({ EUR: 100, USD: 100, JPY: 1, KWD: 1000 });

/** Invoices from before there were other currencies do not say which one they have. */
export const currencyOf = (invoice) => invoice.currency ?? 'EUR';

export function checkCurrency(text) {
  const code = Object.keys(UNITS).find((c) => c.toLowerCase() === text.toLowerCase());
  if (!code) throw new BookError(`unknown currency "${text}"`);
  return code;
}

export function parseAmount(text, currency = 'EUR') {
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(text ?? '')) throw new BookError(`not an amount: ${text}`);
  const [whole, fraction = ''] = text.split('.');
  // As many zeros as the unit has are the decimals it allows.
  const allowed = String(UNITS[currency]).length - 1;
  if (fraction.length > allowed) throw new BookError(`too many decimals for ${currency}: ${text}`);
  return Number(whole) * UNITS[currency] + Number(`${fraction}000`.slice(0, allowed) || 0);
}

export function formatAmount(amount, currency = 'EUR') {
  const unit = UNITS[currency];
  const whole = String(Math.floor(amount / unit));
  return unit === 1 ? whole : `${whole}.${String(unit + (amount % unit)).slice(1)}`;
}

export const formatMoney = (amount, currency) => `${formatAmount(amount, currency)} ${currency}`;
