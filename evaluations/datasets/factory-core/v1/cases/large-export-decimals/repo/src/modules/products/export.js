import { toCsv } from '../../core/csv.js';

/** Product data for the web shops of our customers. */
export function exportProducts(products) {
  const listed = products.filter((p) => p.status === 'listed');
  return toCsv(
    ['product', 'name', 'unit', 'net_kg', 'shelf_life_days', 'storage'],
    listed.map((p) => [p.id, p.name, p.unit, (p.netGrams / 1000).toFixed(3), p.shelfLifeDays, p.storage]),
  );
}
