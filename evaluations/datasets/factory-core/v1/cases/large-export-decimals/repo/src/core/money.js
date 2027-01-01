/** Decimals of the currencies that do not have two (ISO 4217). */
const DECIMALS = { BHD: 3, ISK: 0, JPY: 0, KRW: 0, KWD: 3, TND: 3, VND: 0 };

export const decimalsOf = (currency) => DECIMALS[currency] ?? 2;

/** 1250 in EUR becomes '12.50', in JPY '1250'. */
export function formatMoney(amount, currency) {
  const decimals = decimalsOf(currency);
  return (amount / 10 ** decimals).toFixed(decimals);
}

/** The other way round, for amounts that people type. */
export function parseMoney(text, currency) {
  const value = Number(text);
  if (text.trim() === '' || !Number.isFinite(value)) throw new RangeError(`not an amount: ${text}`);
  return Math.round(value * 10 ** decimalsOf(currency));
}

/** Sums per currency; amounts in different currencies are never added up. */
export function sumByCurrency(rows, field) {
  const sums = new Map();
  for (const row of rows) sums.set(row.currency, (sums.get(row.currency) ?? 0) + row[field]);
  return sums;
}
