/** Invoices in memory; the real store has the same two methods. */
export class InvoiceStore {
  #byId = new Map();

  constructor(invoices = []) {
    for (const invoice of invoices) this.#byId.set(invoice.id, { ...invoice });
  }

  /** The invoices of one customer, newest first. */
  listFor(customerId) {
    return [...this.#byId.values()]
      .filter((invoice) => invoice.customerId === customerId)
      .sort((a, b) => b.issuedOn.localeCompare(a.issuedOn) || a.id.localeCompare(b.id));
  }

  /** One invoice, or null when it does not exist or is not this customer's. */
  findFor(customerId, id) {
    const invoice = this.#byId.get(id);
    return invoice && invoice.customerId === customerId ? invoice : null;
  }
}
