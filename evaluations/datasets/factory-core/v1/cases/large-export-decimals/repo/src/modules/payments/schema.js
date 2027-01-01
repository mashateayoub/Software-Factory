/** Money that came in. */
export const fields = {
  invoiceId: { type: 'text' },
  receivedOn: { type: 'date' },
  amount: { type: 'amount' },
  currency: { type: 'currency' },
  method: { type: 'text', oneOf: ['transfer', 'card', 'cash'] },
  feeBp: { type: 'integer', optional: true },
};

/** What may follow each state. */
export const states = {
  received: ['matched', 'returned'],
  matched: ['returned'],
  returned: [],
};

export const firstState = 'received';
