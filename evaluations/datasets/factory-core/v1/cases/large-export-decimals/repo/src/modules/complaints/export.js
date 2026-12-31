import { toCsv } from '../../core/csv.js';
import { formatMoney } from '../../core/money.js';

export function exportComplaints(complaints) {
  return toCsv(
    ['complaint', 'order', 'received', 'claimed', 'currency', 'status', 'text'],
    complaints.map((c) => {
      const claimed = formatMoney(c.claimed, c.currency);
      return [c.id, c.salesOrderId, c.receivedOn, claimed, c.currency, c.status, c.text];
    }),
  );
}
