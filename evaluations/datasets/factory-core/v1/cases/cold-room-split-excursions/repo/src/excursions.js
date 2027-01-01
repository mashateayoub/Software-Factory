const minutesBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 60_000);

function groupByRoom(readings) {
  const rooms = new Map();
  for (const reading of readings) {
    if (!rooms.has(reading.room)) rooms.set(reading.room, []);
    rooms.get(reading.room).push(reading);
  }
  return rooms;
}

/** When each room was above the limit. `readings` are oldest first. */
export function findExcursions(readings, limit) {
  const found = [];
  for (const [room, own] of groupByRoom(readings)) {
    let open = null;
    for (const { at, celsius } of own) {
      if (celsius > limit) {
        open ??= { room, from: at, to: null, max: celsius, minutes: 0 };
        open.max = Math.max(open.max, celsius);
        open.minutes = minutesBetween(open.from, at);
      } else if (open) {
        found.push({ ...open, to: at, minutes: minutesBetween(open.from, at) });
        open = null;
      }
    }
    if (open) found.push(open);
  }
  return found;
}
