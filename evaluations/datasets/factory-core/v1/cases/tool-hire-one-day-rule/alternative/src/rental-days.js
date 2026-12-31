import { parseTime } from './time.js';

export const minutesBetween = (from, to) => {
  const end = parseTime(to);
  return (end - parseTime(from)) / 60_000;
};

export const chargeableDays = (from, to, options) => {
  const grace = options?.graceMinutes ?? 60;
  let left = minutesBetween(from, to);
  if (left < 0) throw new RangeError('the return is before the pickup');
  let days = 1;
  while ((left -= 1440) > grace) days += 1;
  return days;
};
