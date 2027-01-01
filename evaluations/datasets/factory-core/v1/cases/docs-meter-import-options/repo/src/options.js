const DEFAULTS = {
  delimiter: ';',
  header: true,
  unit: 'kWh',
  skipInvalid: false,
};

/** Fill in what the caller left out and refuse what cannot work. */
export function resolveOptions(options) {
  const settings = { ...DEFAULTS, ...options };
  settings.decimal ??= settings.delimiter === ',' ? '.' : ',';
  if (settings.decimal === settings.delimiter) throw new TypeError('delimiter and decimal must be different');
  if (!['kWh', 'MWh'].includes(settings.unit)) throw new TypeError(`unknown unit: ${settings.unit}`);
  return settings;
}
