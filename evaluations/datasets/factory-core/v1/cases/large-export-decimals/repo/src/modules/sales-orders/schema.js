/** Orders of our customers. */
export const fields = {
  customerId: { type: 'text' },
  deliverOn: { type: 'date' },
  lines: { type: 'lines' },
  total: { type: 'amount' },
  currency: { type: 'currency' },
  note: { type: 'text', optional: true },
};

/** What may follow each state. */
export const states = {
  open: ['confirmed', 'cancelled'],
  confirmed: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

export const firstState = 'open';
