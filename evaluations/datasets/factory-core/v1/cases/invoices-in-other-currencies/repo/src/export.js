import { paid, total } from './invoice.js';
import { formatAmount } from './money.js';

const field = (value) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

export function toCsv(invoices) {
  const rows = invoices.map((i) => [
    i.number,
    i.customer,
    i.issuedOn,
    i.dueOn,
    formatAmount(total(i)),
    formatAmount(paid(i)),
  ]);
  return [['number', 'customer', 'issued', 'due', 'total', 'paid'], ...rows]
    .map((r) => r.map(field).join(',') + '\n')
    .join('');
}
