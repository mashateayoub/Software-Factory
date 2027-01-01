import { parseTime } from './time.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * Started periods of 24 hours between two shop times, at least 1. A period started by no more than
 * `graceMinutes` does not count.
 */
export function chargeableDays(from, to, { graceMinutes = 60 } = {}) {
  // The end is read first, as the callers always did, so the same bad text is reported.
  const ms = parseTime(to) - parseTime(from);
  if (ms < 0) throw new RangeError('the return is before the pickup');
  const full = Math.floor(ms / DAY);
  const rest = ms - full * DAY;
  return Math.max(1, rest > graceMinutes * MINUTE ? full + 1 : full);
}
