import { toCsv } from '../../core/csv.js';
import { formatMoney, sumByCurrency } from '../../core/money.js';

/** Open obligations: what we ordered and did not get yet, with a total for each currency. */
export function exportPurchaseOrders(orders) {
  const open = orders.filter((o) => o.status === 'sent');
  const lines = open.map((o) => [
    o.id,
    o.supplierId,
    o.expectedOn,
    formatMoney(o.total, o.currency),
    o.currency,
  ]);
  for (const [currency, sum] of sumByCurrency(open, 'total'))
    lines.push(['total', '', '', formatMoney(sum, currency), currency]);
  return toCsv(['order', 'supplier', 'expected', 'total', 'currency'], lines);
}
