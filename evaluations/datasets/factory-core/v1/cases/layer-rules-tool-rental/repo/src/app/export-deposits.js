import { writeFileSync } from 'node:fs';
import { formatCents } from '../shared/money.js';

/** The bookkeeper gets a list of the deposits that the shop still holds. */
export function exportDeposits({ store }, path) {
  const open = store.rentals().filter((r) => r.status !== 'returned' && r.deposit > 0);
  const lines = open.map((r) => [r.id, r.customerId, formatCents(r.deposit)].join(';'));
  writeFileSync(path, ['rental;customer;deposit', ...lines].join('\n') + '\n');
  return open.length;
}
