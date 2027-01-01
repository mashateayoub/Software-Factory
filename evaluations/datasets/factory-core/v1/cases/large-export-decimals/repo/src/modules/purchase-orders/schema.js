/** What we order from suppliers. */
export const fields = {
  supplierId: { type: 'text' },
  expectedOn: { type: 'date' },
  total: { type: 'amount' },
  currency: { type: 'currency' },
  reference: { type: 'text', optional: true },
};

/** What may follow each state. */
export const states = {
  draft: ['sent', 'cancelled'],
  sent: ['received', 'cancelled'],
  received: [],
  cancelled: [],
};

export const firstState = 'draft';
