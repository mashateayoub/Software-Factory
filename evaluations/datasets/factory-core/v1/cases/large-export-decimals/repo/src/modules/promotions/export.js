import { toCsv } from '../../core/csv.js';

export const exportPromotions = (promotions) =>
  toCsv(
    ['promotion', 'name', 'product', 'discount_percent', 'starts', 'ends', 'status'],
    promotions.map((p) => [
      p.id,
      p.name,
      p.productId,
      (p.discountBp / 100).toFixed(2),
      p.startsOn,
      p.endsOn,
      p.status,
    ]),
  );
