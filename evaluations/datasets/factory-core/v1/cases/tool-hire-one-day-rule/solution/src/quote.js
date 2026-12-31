import { itemPrice, sum } from './prices.js';
import { chargeableDays } from './rental-days.js';

/** What a rental would cost. */
export function quote({ items, pickup, until }) {
  const days = chargeableDays(pickup, until);
  const lines = items.map((item) => ({ name: item.name, amount: itemPrice(item, days) }));
  return { days, lines, total: sum(lines.map((l) => l.amount)) };
}
