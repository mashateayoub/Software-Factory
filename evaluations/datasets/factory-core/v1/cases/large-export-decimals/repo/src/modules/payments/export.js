import { toCsv } from '../../core/csv.js';
import { formatMoney } from '../../core/money.js';

const percent = (basisPoints) => (basisPoints / 100).toFixed(2);

export function exportPayments(payments) {
  const header = ['payment', 'invoice', 'received', 'amount', 'currency', 'method', 'fee_percent'];
  return toCsv(
    header,
    payments.map((p) => {
      const amount = formatMoney(p.status === 'returned' ? -p.amount : p.amount, p.currency);
      return [p.id, p.invoiceId, p.receivedOn, amount, p.currency, p.method, percent(p.feeBp ?? 0)];
    }),
  );
}
