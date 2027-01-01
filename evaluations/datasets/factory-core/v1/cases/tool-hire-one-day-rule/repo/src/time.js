/** Milliseconds for a shop time such as '2026-03-02T09:00'. */
export function parseTime(text) {
  const ms = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) ? Date.parse(`${text}:00Z`) : NaN;
  if (Number.isNaN(ms)) throw new TypeError(`not a time: ${text}`);
  return ms;
}
