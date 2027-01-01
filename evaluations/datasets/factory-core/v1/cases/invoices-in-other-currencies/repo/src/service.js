import { BookError } from './errors.js';
import { checkDay, makeInvoice, open } from './invoice.js';
import { formatMoney } from './money.js';
import { readBook, writeBook } from './store.js';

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
    const { customer, lines } = this.get(number);
    return this.add({ number: next, customer, issuedOn, dueOn, lines });
  }

  pay(number, amount, on) {
    const invoice = this.get(number);
    checkDay(on);
    if (amount < 1) throw new BookError('a payment is more than nothing');
    if (amount > open(invoice)) throw new BookError(`invoice ${number} has only ${formatMoney(open(invoice))} open`);
    invoice.payments.push({ on, amount });
    this.#save();
    return invoice;
  }

  /** Open amounts by customer: [{ customer, open }], sorted by name. */
  customers() {
    const sums = new Map();
    for (const i of this.book.invoices) sums.set(i.customer, (sums.get(i.customer) ?? 0) + open(i));
    return [...sums]
      .filter(([, sum]) => sum > 0)
      .map(([customer, sum]) => ({ customer, open: sum }))
      .sort((a, b) => (a.customer < b.customer ? -1 : 1));
  }

  /** { open, overdue } on a day. */
  summary(on) {
    checkDay(on);
    const result = { open: 0, overdue: 0 };
    for (const i of this.book.invoices) {
      result.open += open(i);
      if (i.dueOn < on) result.overdue += open(i);
    }
    return result;
  }

  #save() {
    writeBook(this.file, this.book);
  }
}
