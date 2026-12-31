import { sum } from './prices.js';
import { chargeableDays, minutesBetween } from './rental-days.js';

const daysAfter = (due, now) =>
  minutesBetween(due, now) > 0 ? chargeableDays(due, now, { graceMinutes: 0 }) : 0;

/** Fee and reminder for a rental that should be back at `rental.due`. */
export function overdue({ id, items, due }, now) {
  const daysLate = daysAfter(due, now);
  if (!daysLate) return { id, daysLate: 0, fee: 0, text: null };
  const fee = Math.round(daysLate * sum(items.map((item) => item.dayRate)) * 1.5);
  const unit = daysLate === 1 ? 'day' : 'days';
  return { id, daysLate, fee, text: `Rental ${id} is ${daysLate} ${unit} late. Fee so far: ${(fee / 100).toFixed(2)}` };
}
