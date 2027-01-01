import { toCsv } from '../../core/csv.js';

/** The food inspection asks for this list once a year. */
export const exportColdChain = (checks) =>
  toCsv(
    ['truck', 'checked', 'compartment', 'celsius'],
    checks.map((c) => [c.truck, c.checkedOn, c.compartment, (c.tenthsCelsius / 10).toFixed(1)]),
  );
