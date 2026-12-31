import { BookError } from './errors.js';
import { checkDay, makeInvoice, open } from './invoice.js';
import { formatMoney, parseAmount, parseCurrency } from './money.js';
import { readBook, writeBook } from './store.js';

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export class InvoiceBook {
  constructor(file) {
    this.file = file;
    this.book = readBook(file);
  }

  list() {
    return this.book.invoices;
  }

  get(number) {
    const invoice = this.book.invoices.find((i) => i.number === number);
    if (!invoice) throw new BookError(`there is no invoice ${number}`);
    return invoice;
  }

  add(fields) {
    const invoice = makeInvoice(fields);
    if (this.book.invoices.some((i) => i.number === invoice.number))
      throw new BookError(`invoice ${invoice.number} exists already`);
    this.book.invoices.push(invoice);
    this.#save();
    return invoice;
  }

  repeat(number, { number: next, issuedOn, dueOn }) {
    const { customer, currency, lines } = this.get(number);
    return this.add({ number: next, customer, currency, issuedOn, dueOn, lines });
  }

  /** `amount` as typed; `currency` is optional, and only checked. */
  pay(number, typed, on, currency) {
    const invoice = this.get(number);
    if (currency !== undefined && parseCurrency(currency) !== invoice.currency)
      throw new BookError(`invoice ${number} is in ${invoice.currency}`);
    const amount = parseAmount(typed, invoice.currency);
    checkDay(on);
    if (amount < 1) throw new BookError('a payment is more than nothing');
    if (amount > open(invoice)) throw new BookError(`invoice ${number} has only ${formatMoney(open(invoice), invoice.currency)} open`);
    invoice.payments.push({ on, amount });
    this.#save();
    return invoice;
  }

  /** Open amounts by customer and currency: [{ customer, currency, open }], sorted by both. */
  customers() {
    const sums = new Map();
    for (const i of this.book.invoices) {
      const key = JSON.stringify([i.customer, i.currency]);
      const sum = sums.get(key) ?? { customer: i.customer, currency: i.currency, open: 0 };
      sum.open += open(i);
      sums.set(key, sum);
    }
    return [...sums.values()]
      .filter((s) => s.open > 0)
      .sort((a, b) => compare(a.customer, b.customer) || compare(a.currency, b.currency));
  }

  /** What is open on a day: [{ currency, open, overdue }], sorted by currency. */
  summary(on) {
    checkDay(on);
    const sums = new Map();
    for (const i of this.book.invoices) {
      if (!open(i)) continue;
      const sum = sums.get(i.currency) ?? { currency: i.currency, open: 0, overdue: 0 };
      sum.open += open(i);
      if (i.dueOn < on) sum.overdue += open(i);
      sums.set(i.currency, sum);
    }
    return [...sums.values()].sort((a, b) => compare(a.currency, b.currency));
  }

  #save() {
    writeBook(this.file, this.book);
  }
}
