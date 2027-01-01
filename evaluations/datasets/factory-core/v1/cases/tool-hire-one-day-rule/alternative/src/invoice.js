import { itemPrice, sum } from './prices.js';
import { chargeableDays, minutesBetween } from './rental-days.js';

/** The bill after the tools came back. `toPay` is negative when the shop owes the customer money. */
export function invoice(rental) {
  if (minutesBetween(rental.pickup, rental.returned) < 0)
    throw new RangeError(`rental ${rental.id}: the return is before the pickup`);
  const days = chargeableDays(rental.pickup, rental.returned);
  const lines = rental.items.map((item) => ({
    name: `${item.name}, ${days} ${days === 1 ? 'day' : 'days'}`,
    amount: itemPrice(item, days),
  }));
  const total = sum(lines.map((l) => l.amount));
  return { id: rental.id, days, lines, total, toPay: total - (rental.deposit ?? 0) };
}
