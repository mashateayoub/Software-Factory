import { toCsv } from '../../core/csv.js';
import { formatMoney } from '../../core/money.js';

/** Customs bills the duty in euros, whatever currency the goods were bought in. */
export function exportCustoms(entries) {
  return toCsv(
    ['entry', 'order', 'declared', 'tariff', 'goods_value', 'currency', 'rate_percent', 'duty_eur'],
    entries.map((e) => [
      e.id,
      e.purchaseOrderId,
      e.declaredOn,
      e.tariffCode,
      formatMoney(e.goodsValue, e.currency),
      e.currency,
      (e.rateBp / 100).toFixed(2),
      (e.dutyEurCents / 100).toFixed(2),
    ]),
  );
}
