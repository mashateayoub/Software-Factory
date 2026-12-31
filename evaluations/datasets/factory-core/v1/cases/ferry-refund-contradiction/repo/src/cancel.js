import { refundFor } from './refund.js';

/** Returns the changed ticket. Tickets that wait for the counter keep their seat until somebody decides. */
export function cancelTicket(ticket, now, ledger) {
  if (ticket.status !== 'valid') throw new Error(`the ticket is ${ticket.status}`);
  const refund = refundFor(ticket, now);
  if (refund.decision === 'counter') return { ...ticket, status: 'at-counter' };
  if (refund.cents > 0) ledger.push({ ticket: ticket.id, cents: -refund.cents, at: now.toISOString() });
  return { ...ticket, status: 'cancelled', refundedCents: refund.cents };
}
