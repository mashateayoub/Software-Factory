import { percentOf } from '../shared/money.js';
import { repairPrice } from '../infra/price-list.js';

const SHARE = { wear: 0, careless: 60, lost: 100 };

/** What the customer pays for damage, never more than the tool is worth. */
export function damageCharge(tool, { kind, part }) {
  if (kind === 'lost') return tool.value;
  return Math.min(tool.value, percentOf(repairPrice(tool.category, part), SHARE[kind] ?? 0));
}
