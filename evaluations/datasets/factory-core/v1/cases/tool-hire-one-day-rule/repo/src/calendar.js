import { parseTime } from './time.js';

const DAY = 24 * 60 * 60 * 1000;

/** Calendar days ('2026-03-02') a rental blocks on the planning board, first and last included. */
export function blockedDays({ pickup, until }) {
  const first = Math.floor(parseTime(pickup) / DAY);
  const last = Math.floor(parseTime(until) / DAY);
  const days = [];
  for (let d = first; d <= last; d++) days.push(new Date(d * DAY).toISOString().slice(0, 10));
  return days;
}
