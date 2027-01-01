// Amounts are whole cents everywhere.
export { roundToFiveCents } from '../domain/pricing.js';

export const formatCents = (cents) => `${(cents / 100).toFixed(2)} EUR`;

export function percentOf(cents, percent) {
  return Math.round((cents * percent) / 100);
}
