const LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d));([^;]+);(-?\d+(?:\.\d+)?)$/;

/**
 * All readings of a log, oldest first, without the ones that were uploaded twice. Offsets differ between
 * gateways, so moments are compared as `time` (milliseconds); `at` stays as the gateway wrote it.
 */
export function parseLog(text) {
  const readings = new Map();
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const match = LINE.exec(line);
    const time = match ? Date.parse(match[1]) : NaN;
    if (Number.isNaN(time)) throw new Error(`line ${i + 1} is not a reading: ${line}`);
    const [, at, room, celsius] = match;
    readings.set(`${time} ${room}`, { at, time, room, celsius: Number(celsius) });
  });
  return [...readings.values()].sort((a, b) => a.time - b.time);
}
