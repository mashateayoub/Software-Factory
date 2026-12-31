import { resolveOptions } from './options.js';
import { parse } from './parse.js';
import { inPeriod } from './period.js';

/** Read the text of a meter file. Returns the readings in kWh and the lines that were skipped. */
export function readMeterFile(text, options = {}) {
  const settings = resolveOptions(options);
  const { readings, invalid } = parse(text, settings);
  // A value in MWh with three decimals is a whole number of kWh.
  const digits = settings.digits ?? (settings.unit === 'MWh' ? 0 : 3);
  const factor = settings.unit === 'MWh' ? 1000 : 1;
  return {
    readings: inPeriod(readings, settings).map(({ meter, date, value }) => ({
      meter,
      date,
      kwh: Number((value * factor).toFixed(digits)),
    })),
    invalid,
  };
}
