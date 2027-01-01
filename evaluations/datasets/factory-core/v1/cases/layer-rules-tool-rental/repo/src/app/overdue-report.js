import { basename } from 'node:path';
import { isOverdue } from '../domain/rental.js';
import { daysBetween } from '../shared/clock.js';

/** Overdue rentals, the longest first. `archive` adds the ones from an older data folder. */
export async function overdueReport({ store, clock }, { archive } = {}) {
  const today = clock.today();
  let rentals = store.rentals().map((r) => ({ ...r, source: 'current' }));
  if (archive) {
    const { JsonStore } = await import('../infra/json-store.js');
    const old = new JsonStore(archive).rentals();
    rentals = rentals.concat(old.map((r) => ({ ...r, source: basename(archive) })));
  }
  return rentals
    .filter((r) => isOverdue(r, today))
    .map((r) => ({ id: r.id, source: r.source, daysLate: daysBetween(r.to, today) }))
    .sort((a, b) => b.daysLate - a.daysLate);
}
