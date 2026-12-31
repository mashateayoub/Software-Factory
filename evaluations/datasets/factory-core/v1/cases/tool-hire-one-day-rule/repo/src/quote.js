import { itemPrice, sum } from './prices.js';
import { parseTime } from './time.js';

const DAY = 24 * 60 * 60 * 1000;
const GRACE = 60 * 60 * 1000;

/** What a rental would cost. */
export function quote({ items, pickup, until }) {
  const ms = parseTime(until) - parseTime(pickup);
  if (ms < 0) throw new RangeError('the return is before the pickup');
  const full = Math.floor(ms / DAY);
  const rest = ms - full * DAY;
  const days = Math.max(1, rest > GRACE ? full + 1 : full);

  const lines = items.map((item) => ({ name: item.name, amount: itemPrice(item, days) }));
  return { days, lines, total: sum(lines.map((l) => l.amount)) };
}
