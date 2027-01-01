/** Keep the readings of a period: from the day `from` to the day before `until`. */
export function inPeriod(readings, { from, until }) {
  return readings.filter((r) => (from === undefined || r.date >= from) && (until === undefined || r.date < until));
}
