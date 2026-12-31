import { daysBetween } from '../shared/clock.js';
import { depositRefund } from './deposit.js';

/** Late days cost one and a half times the day rate. */
export function settle({ rental, tool, price, deposit, damages, returnedOn }) {
  const lateDays = Math.max(0, daysBetween(rental.to, returnedOn));
  const lateFee = Math.round(lateDays * tool.dayRate * 1.5);
  return { price, lateFee, refund: depositRefund(deposit, tool, damages) };
}
