import { itemPrice, sum } from './prices.js';
import { chargeableDays } from './rental-days.js';

function daysOf(rental) {
  try {
    return chargeableDays(rental.pickup, rental.returned);
  } catch (e) {
    if (e instanceof RangeError) throw new RangeError(`rental ${rental.id}: ${e.message}`);
    throw e;
  }
}

/** The bill after the tools came back. `toPay` is negative when the shop owes the customer money. */
export function invoice(rental) {
  const days = daysOf(rental);
  const lines = rental.items.map((item) => ({
    name: `${item.name}, ${days} ${days === 1 ? 'day' : 'days'}`,
    amount: itemPrice(item, days),
  }));
  const total = sum(lines.map((l) => l.amount));
  return { id: rental.id, days, lines, total, toPay: total - (rental.deposit ?? 0) };
}
