import { toCsv } from '../../core/csv.js';

/** Partners check this list against their own count of crates. */
export function exportCrateDeposits(deposits) {
  const lines = [];
  for (const d of deposits) {
    if (d.status === 'returned') continue;
    const digits = String(d.deposit).padStart(3, '0');
    const deposit = `${digits.slice(0, -2)}.${digits.slice(-2)}`;
    lines.push([d.partnerId, d.id, d.handedOutOn, d.crates, deposit, d.currency, d.status]);
  }
  return toCsv(['partner', 'deposit_id', 'handed_out', 'crates', 'deposit', 'currency', 'status'], lines);
}
