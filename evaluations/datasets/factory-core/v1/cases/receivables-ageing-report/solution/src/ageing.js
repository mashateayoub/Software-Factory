import { daysBetween } from './dates.js';
import { byName } from './reports.js';

const COLUMNS = ['customer', 'not due', '1-30', '31-60', 'over 60', 'credit', 'total'];

/** The column for an invoice that is this many days late. */
const column = (days) => (days <= 0 ? 'not due' : days <= 30 ? '1-30' : days <= 60 ? '31-60' : 'over 60');

/** The invoices of one customer with what is still open, and the money that no invoice needed. */
function settle(entries) {
  const invoices = entries
    .filter((e) => e.type === 'invoice')
    .map((e) => ({ number: e.number, due: e.due, open: e.cents }))
    .sort((a, b) => byName(a.due, b.due) || byName(a.number, b.number));
  let unused = 0;
  const pay = (invoice, cents) => {
    const paid = Math.min(invoice.open, cents);
    invoice.open -= paid;
    return cents - paid;
  };
  for (const entry of entries.filter((e) => e.type !== 'invoice')) {
    const named = invoices.find((i) => i.number === entry.invoice);
    unused += named ? pay(named, entry.cents) : entry.cents;
  }
  for (const invoice of invoices) unused = pay(invoice, unused);
  return { invoices, unused };
}

function rowOf(entries, asOf) {
  const { invoices, unused } = settle(entries);
  const row = { 'not due': 0, '1-30': 0, '31-60': 0, 'over 60': 0, credit: unused, total: -unused };
  for (const { due, open } of invoices) {
    row[column(daysBetween(due, asOf))] += open;
    row.total += open;
  }
  return row;
}

const field = (text) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** What each customer owes on a day, by how late it is, as lines of CSV. */
export function ageing(entries, asOf) {
  const known = entries.filter((e) => e.date <= asOf);
  const customers = [...new Set(known.map((e) => e.customer))].sort(byName);
  const rows = customers
    .map((customer) => ({ customer, ...rowOf(known.filter((e) => e.customer === customer), asOf) }))
    .filter((row) => COLUMNS.slice(1).some((c) => row[c] !== 0));
  const sum = Object.fromEntries(COLUMNS.slice(1).map((c) => [c, rows.reduce((n, row) => n + row[c], 0)]));
  return [
    COLUMNS.join(','),
    ...[...rows, { customer: 'TOTAL', ...sum }].map((row) =>
      [field(row.customer), ...COLUMNS.slice(1).map((c) => (row[c] / 100).toFixed(2))].join(','),
    ),
  ];
}
