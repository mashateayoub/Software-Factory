import { toCsv } from '../../core/csv.js';
import { amountText } from '../../core/amount-text.js';

/** Partners check this list against their own count of crates. */
export function exportCrateDeposits(deposits) {
  const lines = [];
  for (const d of deposits) {
    if (d.status === 'returned') continue;
    lines.push([
      d.partnerId,
      d.id,
      d.handedOutOn,
      d.crates,
      amountText(d.deposit, d.currency),
      d.currency,
      d.status,
    ]);
  }
  return toCsv(['partner', 'deposit_id', 'handed_out', 'crates', 'deposit', 'currency', 'status'], lines);
}
