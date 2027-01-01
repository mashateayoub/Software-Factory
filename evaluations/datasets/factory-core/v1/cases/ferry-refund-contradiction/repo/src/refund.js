import { fareOf } from './fares.js';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

/**
 * What the passenger gets back when the ticket is cancelled at `now` (a Date).
 * `{ decision: 'refund', cents }`, or `{ decision: 'counter' }` when a person has to decide.
 */
export function refundFor(ticket, now) {
  const left = Date.parse(ticket.departsAt) - now.getTime();
  if (left <= 0) throw new Error('the ferry has left');
  if (left < TWO_HOURS_MS) return { decision: 'counter' };
  return { decision: 'refund', cents: Math.round((ticket.cents * fareOf(ticket).refundPercent) / 100) };
}
