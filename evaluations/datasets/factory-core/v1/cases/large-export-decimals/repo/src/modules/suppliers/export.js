import { toCsv } from '../../core/csv.js';

const plain = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: false,
});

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
        plain.format(s.creditLimit / 1e2),
        s.currency,
        s.deliveryDays,
        s.organic ? 'yes' : 'no',
      ]),
  );
}
