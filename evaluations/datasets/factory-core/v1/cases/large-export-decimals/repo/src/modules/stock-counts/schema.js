/** What is really on the shelves. */
export const fields = {
  productId: { type: 'text' },
  countedOn: { type: 'date' },
  expectedGrams: { type: 'integer' },
  countedGrams: { type: 'integer' },
  countedBy: { type: 'text' },
};

/** What may follow each state. */
export const states = {
  counted: ['accepted', 'recount'],
  recount: ['accepted'],
  accepted: [],
};

export const firstState = 'counted';
