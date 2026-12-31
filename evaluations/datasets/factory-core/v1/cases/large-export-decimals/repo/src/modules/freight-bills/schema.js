/** Bills of the carriers. */
export const fields = {
  carrier: { type: 'text' },
  route: { type: 'text' },
  billedOn: { type: 'date' },
  grams: { type: 'positive' },
  cost: { type: 'amount' },
  currency: { type: 'currency' },
};

/** What may follow each state. */
export const states = {
  received: ['checked', 'disputed'],
  disputed: ['checked', 'refused'],
  checked: ['paid'],
  refused: [],
  paid: [],
};

export const firstState = 'received';
