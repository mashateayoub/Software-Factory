import { itemPrice, sum } from './prices.js';
import * as rule from './rental-days.js';

/** What a rental would cost. */
export function quote({ items, pickup, until }) {
  const days = rule.chargeableDays(pickup, until);
  const lines = items.map((item) => ({ name: item.name, amount: itemPrice(item, days) }));
  return { days, lines, total: sum(lines.map((l) => l.amount)) };
}
