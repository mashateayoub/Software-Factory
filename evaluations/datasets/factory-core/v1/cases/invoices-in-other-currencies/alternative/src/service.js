import { BookError } from './errors.js';
import { checkDay, makeInvoice, open } from './invoice.js';
import { currencyOf, formatMoney } from './money.js';
import { readBook, writeBook } from './store.js';

const sumOpen = (invoices) => invoices.reduce((sum, i) => sum + open(i), 0);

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
    const old = this.get(number);
    return this.add({ number: next, customer: old.customer, currency: currencyOf(old), issuedOn, dueOn, lines: old.lines });
  }

  pay(number, amount, on) {
    const invoice = this.get(number);
    checkDay(on);
    if (amount < 1) throw new BookError('a payment is more than nothing');
    if (amount > open(invoice)) throw new BookError(`invoice ${number} has only ${formatMoney(open(invoice), currencyOf(invoice))} open`);
    invoice.payments.push({ on, amount });
    this.#save();
    return invoice;
  }

  /** The unpaid invoices of each currency, by code. */
  #unpaid() {
    const unpaid = this.book.invoices.filter((i) => open(i) > 0);
    const codes = [...new Set(unpaid.map(currencyOf))].sort();
    return codes.map((currency) => ({ currency, invoices: unpaid.filter((i) => currencyOf(i) === currency) }));
  }

  /** Open amounts by customer and currency: [{ customer, currency, open }], sorted by both. */
  customers() {
    const names = [...new Set(this.book.invoices.map((i) => i.customer))].sort();
    const unpaid = this.#unpaid();
    return names.flatMap((customer) =>
      unpaid
        .map(({ currency, invoices }) => ({ customer, currency, open: sumOpen(invoices.filter((i) => i.customer === customer)) }))
        .filter((c) => c.open > 0),
    );
  }

  /** What is open on a day: [{ currency, open, overdue }], sorted by currency. */
  summary(on) {
    checkDay(on);
    return this.#unpaid().map(({ currency, invoices }) => ({
      currency,
      open: sumOpen(invoices),
      overdue: sumOpen(invoices.filter((i) => i.dueOn < on)),
    }));
  }

  #save() {
    writeBook(this.file, this.book);
  }
}
