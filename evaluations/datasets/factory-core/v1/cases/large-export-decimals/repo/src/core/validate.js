import { isDate } from './dates.js';
import { RuleError } from './errors.js';

const TYPES = {
  text: (v) => typeof v === 'string' && v.trim().length > 0,
  integer: (v) => Number.isInteger(v),
  positive: (v) => Number.isInteger(v) && v > 0,
  amount: (v) => Number.isInteger(v),
  currency: (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v),
  date: (v) => typeof v === 'string' && isDate(v),
  flag: (v) => typeof v === 'boolean',
  lines: (v) => Array.isArray(v) && v.length > 0,
};

/** Fields are `{ type, optional?, oneOf? }`. Unknown fields are refused: they are usually typing errors. */
export function validate(fields, input) {
  const problems = [];
  for (const name of Object.keys(input)) if (!fields[name]) problems.push(`${name} is not a known field`);
  for (const [name, { type, optional, oneOf }] of Object.entries(fields)) {
    const value = input[name];
    if (value === undefined || value === null) {
      if (!optional) problems.push(`${name} is missing`);
    } else if (!TYPES[type](value)) problems.push(`${name} is not a valid ${type}`);
    else if (oneOf && !oneOf.includes(value)) problems.push(`${name} must be one of ${oneOf.join(', ')}`);
  }
  if (problems.length) throw new RuleError('INVALID', problems.join('; '), { problems });
  return input;
}
