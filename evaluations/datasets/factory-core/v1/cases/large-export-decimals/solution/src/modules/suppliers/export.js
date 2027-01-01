import { toCsv } from '../../core/csv.js';
import { formatMoney } from '../../core/money.js';

/** The list that purchasing sends to the bank every quarter: what each supplier lets us owe. */
export function exportSuppliers(suppliers) {
  return toCsv(
    ['supplier', 'name', 'country', 'limit', 'currency', 'delivery_days', 'organic'],
    suppliers
      .filter((s) => s.status !== 'rejected')
      .map((s) => [
        s.id,
        s.name,
        s.country,
        formatMoney(s.creditLimit, s.currency),
        s.currency,
        s.deliveryDays,
        s.organic ? 'yes' : 'no',
      ]),
  );
}
