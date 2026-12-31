const DAY_MS = 24 * 60 * 60 * 1000;

export const systemClock = { today: () => new Date().toISOString().slice(0, 10) };

/** Whole days from one ISO date to another; negative when `to` is earlier. */
export function daysBetween(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

export function addDays(date, days) {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}
