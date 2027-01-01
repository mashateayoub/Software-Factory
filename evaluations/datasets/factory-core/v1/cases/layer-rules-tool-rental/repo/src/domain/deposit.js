import { percentOf } from '../shared/money.js';
import { damageCharge } from './damage.js';

/** Trade customers pay no deposit for hand tools. */
export function depositFor(tool, customer) {
  if (customer.trade && tool.category === 'hand') return 0;
  return percentOf(tool.value, tool.category === 'machine' ? 30 : 20);
}

/** What goes back to the customer after the tool was inspected. */
export function depositRefund(deposit, tool, damages) {
  const charged = damages.reduce((sum, d) => sum + damageCharge(tool, d), 0);
  return Math.max(0, deposit - charged);
}
