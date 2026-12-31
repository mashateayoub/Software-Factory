/**
 * Split the text into readings. With `skipInvalid` it goes on after a bad line, until there are more
 * than `maxInvalid` (50) of them.
 */
export function parse(text, settings) {
  const { delimiter, decimal, header, skipInvalid, trimIds = true, maxInvalid = 10, onInvalid } = settings;
  const readings = [];
  const invalid = [];
  const lines = text.split(/\r?\n/);
  for (let i = header ? 1 : 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const [meter = '', date = '', value = ''] = lines[i].split(delimiter);
    const number = Number(value.trim().replace(decimal, '.') || NaN);
    const reason = !meter.trim()
      ? 'no meter'
      : !/^\d{4}-\d{2}-\d{2}$/.test(date.trim())
        ? 'no date'
        : Number.isNaN(number)
          ? 'no value'
          : null;
    if (!reason) {
      readings.push({ meter: trimIds ? meter.trim() : meter, date: date.trim(), value: number });
      continue;
    }
    if (!skipInvalid) throw new Error(`line ${i + 1}: ${reason}`);
    const bad = { line: i + 1, reason };
    invalid.push(bad);
    onInvalid?.(bad);
    if (invalid.length > maxInvalid) throw new Error(`more than ${maxInvalid} invalid lines`);
  }
  return { readings, invalid };
}
