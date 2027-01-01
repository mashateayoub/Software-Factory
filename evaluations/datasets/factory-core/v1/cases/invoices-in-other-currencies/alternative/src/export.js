import { paid, total } from './invoice.js';
import { currencyOf, formatAmount } from './money.js';

const field = (value) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

export function toCsv(invoices) {
  const rows = invoices.map((i) => [
    i.number,
    i.customer,
    i.issuedOn,
    i.dueOn,
    formatAmount(total(i), currencyOf(i)),
    formatAmount(paid(i), currencyOf(i)),
    currencyOf(i),
  ]);
  return [['number', 'customer', 'issued', 'due', 'total', 'paid', 'currency'], ...rows]
    .map((r) => r.map(field).join(',') + '\n')
    .join('');
}
