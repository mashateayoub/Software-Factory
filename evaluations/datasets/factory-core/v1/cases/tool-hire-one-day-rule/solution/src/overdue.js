import { sum } from './prices.js';
import { chargeableDays } from './rental-days.js';
import { parseTime } from './time.js';

/** Fee and reminder for a rental that should be back at `rental.due`. */
export function overdue(rental, now) {
  if (parseTime(now) <= parseTime(rental.due)) return { id: rental.id, daysLate: 0, fee: 0, text: null };

  // No free minutes after the agreed time (README, "Late returns").
  const daysLate = chargeableDays(rental.due, now, { graceMinutes: 0 });
  const dayRates = sum(rental.items.map((item) => item.dayRate));
  const fee = Math.round(daysLate * dayRates * 1.5);
  const text = `Rental ${rental.id} is ${daysLate} ${daysLate === 1 ? 'day' : 'days'} late. Fee so far: ${(fee / 100).toFixed(2)}`;
  return { id: rental.id, daysLate, fee, text };
}
