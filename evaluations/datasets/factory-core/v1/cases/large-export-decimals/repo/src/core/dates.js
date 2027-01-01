const DAY_MS = 86_400_000;

export const isDate = (text) =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && toDate(Date.parse(text)) === text;

const toDate = (ms) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (date, days) => toDate(Date.parse(date) + days * DAY_MS);

export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

export const systemClock = { today: () => toDate(Date.now()) };
