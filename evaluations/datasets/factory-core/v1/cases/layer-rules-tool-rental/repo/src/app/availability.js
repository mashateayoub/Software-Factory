import { overlaps } from '../domain/index.js';

/** @param {import('../infra/json-store.js').JsonStore} store */
export function isFree(store, toolCode, from, to) {
  return !store.rentals().some((r) => r.toolCode === toolCode && overlaps(r, from, to));
}
