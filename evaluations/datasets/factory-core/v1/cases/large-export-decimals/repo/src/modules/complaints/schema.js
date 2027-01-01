/** When something went wrong with an order. */
export const fields = {
  salesOrderId: { type: 'text' },
  receivedOn: { type: 'date' },
  text: { type: 'text' },
  claimed: { type: 'amount' },
  currency: { type: 'currency' },
};

/** What may follow each state. */
export const states = {
  new: ['accepted', 'rejected'],
  accepted: ['closed'],
  rejected: ['closed'],
  closed: [],
};

export const firstState = 'new';
