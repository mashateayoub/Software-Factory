import { toCsv } from '../../core/csv.js';

const kg = (grams) => (grams / 1000).toFixed(3);

export function exportStockCounts(counts) {
  const accepted = counts.filter((c) => c.status === 'accepted');
  return toCsv(
    ['count', 'product', 'counted', 'expected_kg', 'counted_kg', 'difference_kg'],
    accepted.map((c) => [
      c.id,
      c.productId,
      c.countedOn,
      kg(c.expectedGrams),
      kg(c.countedGrams),
      kg(c.countedGrams - c.expectedGrams),
    ]),
  );
}
