import { BookError } from './errors.js';
import { checkCurrency } from './money.js';

export function checkDay(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text ?? '') || new Date(`${text}T00:00:00Z`).toJSON()?.slice(0, 10) !== text)
    throw new BookError(`not a day: ${text}`);
  return text;
}

/** `lines` are { text, quantity, unitPrice } with the price in the smallest unit of `currency`. */
export function makeInvoice({ number, customer, currency, issuedOn, dueOn, lines }) {
  if (!number) throw new BookError('an invoice needs a number');
  if (!customer) throw new BookError('an invoice needs a customer');
  if (!lines.length) throw new BookError('an invoice needs at least one line');
  if (checkDay(dueOn) < checkDay(issuedOn)) throw new BookError('an invoice cannot be due before it is issued');
  for (const l of lines)
    if (!Number.isInteger(l.quantity) || l.quantity < 1) throw new BookError(`not a quantity in "${l.text}"`);
  return { number, customer, currency: checkCurrency(currency ?? 'EUR'), issuedOn, dueOn, lines, payments: [] };
}

export const total = (invoice) => invoice.lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0);
export const paid = (invoice) => invoice.payments.reduce((sum, p) => sum + p.amount, 0);
export const open = (invoice) => total(invoice) - paid(invoice);
