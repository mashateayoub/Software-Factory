import { CATEGORIES } from '../domain/index.js';

/** Prices of the repair shop in cents, by category and part. */
const REPAIRS = {
  hand: { handle: 900, blade: 1_500 },
  power: { cable: 2_400, motor: 9_500, casing: 4_000 },
  machine: { track: 42_000, hydraulics: 68_000, cabin: 25_000 },
};

export function repairPrice(category, part) {
  if (!CATEGORIES.includes(category)) throw new RangeError(`unknown category: ${category}`);
  const price = REPAIRS[category][part];
  if (price === undefined) throw new RangeError(`no repair price for ${category}/${part}`);
  return price;
}
