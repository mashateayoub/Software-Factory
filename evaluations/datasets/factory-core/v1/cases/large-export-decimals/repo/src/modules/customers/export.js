import { toCsv } from '../../core/csv.js';
import { formatMoney } from '../../core/money.js';

/** Open balances for the accountant, the largest customers of each city together. */
export function exportCustomers(customers) {
  const rows = [...customers].sort((a, b) => a.city.localeCompare(b.city) || b.openBalance - a.openBalance);
  return toCsv(
    ['customer', 'name', 'city', 'group', 'open_balance', 'credit_limit', 'currency', 'status'],
    rows.map((c) => [
      c.id,
      c.name,
      c.city,
      c.group,
      formatMoney(c.openBalance, c.currency),
      formatMoney(c.creditLimit, c.currency),
      c.currency,
      c.status,
    ]),
  );
}
