import { money } from './money.js';

const signed = (entry) => (entry.type === 'invoice' ? entry.cents : -entry.cents);

/** Names in the order of their characters, the same on every machine. */
export const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function balance(entries) {
  const totals = new Map();
  for (const entry of entries) totals.set(entry.customer, (totals.get(entry.customer) ?? 0) + signed(entry));
  return [...totals].sort(([a], [b]) => byName(a, b)).map(([customer, cents]) => `${customer}: ${money(cents)}`);
}

export function invoice(entries, number) {
  const found = entries.find((e) => e.type === 'invoice' && e.number === number);
  if (!found) return [`there is no invoice ${number}`];
  const own = entries.filter((e) => e.invoice === number);
  return [
    `${found.number}  ${found.customer}  due ${found.due}  ${money(found.cents)}`,
    ...own.map((e) => `  ${e.date}  ${e.type} ${e.number}  ${money(-e.cents)}`),
  ];
}
