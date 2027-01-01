import { toCsv } from '../../core/csv.js';
import { amountOf } from '../../core/amount-text.js';
import { kilos } from './units.js';

const cost = amountOf('cost');

/** For the yearly talks with the carriers: cost and weight of every bill, by carrier and route. */
export function exportFreightBills(bills) {
  const sorted = [...bills].sort(
    (a, b) =>
      a.carrier.localeCompare(b.carrier) ||
      a.route.localeCompare(b.route) ||
      a.billedOn.localeCompare(b.billedOn),
  );
  return toCsv(
    ['bill', 'carrier', 'route', 'billed', 'kg', 'cost', 'currency'],
    sorted.map((b) => [b.id, b.carrier, b.route, b.billedOn, kilos(b), cost(b), b.currency]),
  );
}
