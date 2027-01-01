import { findExcursions } from './excursions.js';
import { moment } from './moment.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Oldest first; excursions that started together are in the order of the room name. */
const sortKey = (e) => `${moment(e.from)} ${e.room}`;
const byStart = (a, b) => (sortKey(a) < sortKey(b) ? -1 : 1);

/** The report as text, one line per excursion and a last line with the counts. */
export function report(readings, limit) {
  const lines = findExcursions(readings, limit)
    .sort(byStart)
    .map((e) => `${e.room}  ${e.from} - ${e.to ?? 'still too warm'}  ${e.minutes} min  max ${e.max.toFixed(1)}`);
  const rooms = new Set(readings.map((r) => r.room)).size;
  return [...lines, `${plural(readings.length, 'reading')}, ${plural(rooms, 'room')}`].join('\n');
}
