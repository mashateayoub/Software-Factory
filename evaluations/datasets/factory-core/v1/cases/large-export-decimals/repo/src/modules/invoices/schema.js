/** Invoices to customers. */
export const fields = {
  number: { type: 'text' },
  customerId: { type: 'text' },
  issuedOn: { type: 'date' },
  dueOn: { type: 'date' },
  total: { type: 'amount' },
  currency: { type: 'currency' },
};

/** What may follow each state. */
export const states = {
  draft: ['sent'],
  sent: ['paid', 'overdue', 'cancelled'],
  overdue: ['paid', 'cancelled'],
  paid: [],
  cancelled: [],
};

export const firstState = 'draft';
