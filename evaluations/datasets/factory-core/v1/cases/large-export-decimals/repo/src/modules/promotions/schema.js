/** Lower prices for a while. */
export const fields = {
  name: { type: 'text' },
  productId: { type: 'text' },
  discountBp: { type: 'positive' },
  startsOn: { type: 'date' },
  endsOn: { type: 'date' },
};

/** What may follow each state. */
export const states = {
  planned: ['running', 'dropped'],
  running: ['ended'],
  ended: [],
  dropped: [],
};

export const firstState = 'planned';
