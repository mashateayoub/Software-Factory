import { toCsv } from '../../core/csv.js';
import { amountOf } from '../../core/amount-text.js';

const limit = amountOf('creditLimit');

/** The list that purchasing sends to the bank every quarter: what each supplier lets us owe. */
export function exportSuppliers(suppliers) {
  return toCsv(
    ['supplier', 'name', 'country', 'limit', 'currency', 'delivery_days', 'organic'],
    suppliers
      .filter((s) => s.status !== 'rejected')
      .map((s) => [s.id, s.name, s.country, limit(s), s.currency, s.deliveryDays, s.organic ? 'yes' : 'no']),
  );
}
