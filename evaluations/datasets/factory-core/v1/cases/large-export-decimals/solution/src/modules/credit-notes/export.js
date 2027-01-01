import { toCsv } from '../../core/csv.js';
import { formatMoney, sumByCurrency } from '../../core/money.js';

/** Credit notes for the accountant, with one line for the sum of each currency at the end. */
export function exportCreditNotes(notes) {
  const booked = notes.filter((n) => n.status === 'approved' || n.status === 'settled');
  return toCsv(
    ['credit_note', 'invoice', 'issued', 'reason', 'amount', 'currency'],
    [
      ...booked.map((n) => [
        n.id,
        n.invoiceId,
        n.issuedOn,
        n.reason,
        formatMoney(n.amount, n.currency),
        n.currency,
      ]),
      ...[...sumByCurrency(booked, 'amount')].map(([currency, sum]) => [
        'sum',
        '',
        '',
        '',
        formatMoney(sum, currency),
        currency,
      ]),
    ],
  );
}
