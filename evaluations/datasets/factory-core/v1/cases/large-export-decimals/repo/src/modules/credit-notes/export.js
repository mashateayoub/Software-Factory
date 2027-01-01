import { toCsv } from '../../core/csv.js';
import { sumByCurrency } from '../../core/money.js';

/** Credit notes for the accountant, with one line for the sum of each currency at the end. */
export function exportCreditNotes(notes) {
  const booked = notes.filter((n) => n.status === 'approved' || n.status === 'settled');
  const amount = (cents) => (cents / 100).toFixed(2);
  return toCsv(
    ['credit_note', 'invoice', 'issued', 'reason', 'amount', 'currency'],
    [
      ...booked.map((n) => [n.id, n.invoiceId, n.issuedOn, n.reason, amount(n.amount), n.currency]),
      ...[...sumByCurrency(booked, 'amount')].map(([currency, sum]) => [
        'sum',
        '',
        '',
        '',
        amount(sum),
        currency,
      ]),
    ],
  );
}
