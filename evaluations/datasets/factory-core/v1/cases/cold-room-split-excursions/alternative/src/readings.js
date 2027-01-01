import { moment } from './moment.js';

const LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d));([^;]+);(-?\d+(?:\.\d+)?)$/;

function parseLine(line, number) {
  const match = LINE.exec(line);
  if (!match || Number.isNaN(Date.parse(match[1]))) throw new Error(`line ${number} is not a reading: ${line}`);
  return { at: match[1], room: match[2], celsius: Number(match[3]) };
}

/** All readings of a log, oldest first, without the ones that were uploaded twice. */
export function parseLog(text) {
  const all = text
    .split(/\r?\n/)
    .map((raw, i) => ({ line: raw.trim(), number: i + 1 }))
    .filter(({ line }) => line && !line.startsWith('#'))
    .map(({ line, number }) => parseLine(line, number));
  // A stable sort: of two lines for one moment, the later line of the file comes last.
  const sorted = all
    .map((reading) => ({ reading, key: moment(reading.at) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const newer = new Set();
  const kept = [];
  for (const { reading, key } of sorted.reverse()) {
    const id = `${key} ${reading.room}`;
    if (!newer.has(id)) kept.push(reading);
    newer.add(id);
  }
  return kept.reverse();
}
