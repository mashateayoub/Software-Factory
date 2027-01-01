import { toCsv } from '../../core/csv.js';
import { formatMoney } from '../../core/money.js';

/** Partners check this list against their own count of crates. */
export function exportCrateDeposits(deposits) {
  const lines = [];
  for (const d of deposits) {
    if (d.status === 'returned') continue;
    const deposit = formatMoney(d.deposit, d.currency);
    lines.push([d.partnerId, d.id, d.handedOutOn, d.crates, deposit, d.currency, d.status]);
  }
  return toCsv(['partner', 'deposit_id', 'handed_out', 'crates', 'deposit', 'currency', 'status'], lines);
}
