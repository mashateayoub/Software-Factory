import { toCsv } from '../../core/csv.js';
import { formatMoney } from '../../core/money.js';

export function exportContracts(contracts) {
  const lines = contracts.map(({ id, supplierId, signedOn, endsOn, minimumValue, currency, bonusBp = 0 }) => [
    id,
    supplierId,
    signedOn,
    endsOn,
    formatMoney(minimumValue, currency),
    currency,
    (bonusBp / 100).toFixed(2),
  ]);
  return toCsv(['contract', 'supplier', 'signed', 'ends', 'minimum', 'currency', 'bonus_percent'], lines);
}
