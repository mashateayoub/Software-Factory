/** Prices by customer group and period. */
export const fields = {
  productId: { type: 'text' },
  customerGroup: { type: 'text', oneOf: ['shop', 'kitchen', 'market'] },
  price: { type: 'amount' },
  currency: { type: 'currency' },
  validFrom: { type: 'date' },
  validTo: { type: 'date', optional: true },
};

/** What may follow each state. */
export const states = {
  draft: ['active'],
  active: ['ended'],
  ended: [],
};

export const firstState = 'draft';
