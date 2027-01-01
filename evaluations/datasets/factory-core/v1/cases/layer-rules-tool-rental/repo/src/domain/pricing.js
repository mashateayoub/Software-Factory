import { daysBetween } from '../shared/clock.js';
import { percentOf } from '../shared/money.js';

export const roundToFiveCents = (cents) => Math.round(cents / 5) * 5;

/** The first and the last day both count. From seven days on, every seventh day is free. */
export function rentalPrice(tool, from, to, { trade = false } = {}) {
  const days = daysBetween(from, to) + 1;
  const paidDays = days - Math.floor(days / 7);
  const full = tool.dayRate * paidDays;
  return roundToFiveCents(trade ? full - percentOf(full, 10) : full);
}
