import { sum } from './prices.js';
import { parseTime } from './time.js';

/** Fee and reminder for a rental that should be back at `rental.due`. */
export function overdue(rental, now) {
  const late = parseTime(now) - parseTime(rental.due);
  let daysLate = 0;
  for (let ms = late; ms > 0; ms -= 86_400_000) daysLate++;
  if (daysLate === 0) return { id: rental.id, daysLate: 0, fee: 0, text: null };

  const dayRates = sum(rental.items.map((item) => item.dayRate));
  const fee = Math.round(daysLate * dayRates * 1.5);
  const text = `Rental ${rental.id} is ${daysLate} ${daysLate === 1 ? 'day' : 'days'} late. Fee so far: ${(fee / 100).toFixed(2)}`;
  return { id: rental.id, daysLate, fee, text };
}
