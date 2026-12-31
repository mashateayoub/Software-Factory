import { toCsv } from '../../core/csv.js';
import { formatMoney } from '../../core/money.js';

export function exportPriceLists(prices) {
  const lines = prices
    .filter((p) => p.status !== 'draft')
    .map((p) => [
      p.productId,
      p.customerGroup,
      formatMoney(p.price, p.currency),
      p.currency,
      p.validFrom,
      p.validTo,
    ]);
  return toCsv(['product', 'group', 'price', 'currency', 'from', 'to'], lines);
}
