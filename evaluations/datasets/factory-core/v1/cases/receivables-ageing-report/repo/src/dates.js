const DAY = 24 * 60 * 60 * 1000;

const utc = (text) => new Date(`${text}T00:00:00Z`);

/** Whether a text is a date that exists, written as YYYY-MM-DD. */
export function isDate(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(text)) return false;
  const date = utc(text);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** Days from one date to another; negative if `to` is earlier. */
export const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / DAY);
