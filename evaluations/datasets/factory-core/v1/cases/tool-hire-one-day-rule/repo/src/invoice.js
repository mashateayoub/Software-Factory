import { itemPrice, sum } from './prices.js';
import { parseTime } from './time.js';

const MINUTES_PER_DAY = 1440;

/** The bill after the tools came back. `toPay` is negative when the shop owes the customer money. */
export function invoice(rental) {
  const minutes = (parseTime(rental.returned) - parseTime(rental.pickup)) / 60_000;
  if (minutes < 0) throw new RangeError(`rental ${rental.id}: the return is before the pickup`);
  let days = Math.ceil((minutes - 60) / MINUTES_PER_DAY);
  if (days < 1) days = 1;

  const lines = rental.items.map((item) => ({
    name: `${item.name}, ${days} ${days === 1 ? 'day' : 'days'}`,
    amount: itemPrice(item, days),
  }));
  const total = sum(lines.map((l) => l.amount));
  return { id: rental.id, days, lines, total, toPay: total - (rental.deposit ?? 0) };
}
