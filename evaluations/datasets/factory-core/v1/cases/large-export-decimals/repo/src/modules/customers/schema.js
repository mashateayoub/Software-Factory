/** Shops, kitchens and market stands that buy from us. */
export const fields = {
  name: { type: 'text' },
  city: { type: 'text' },
  group: { type: 'text', oneOf: ['shop', 'kitchen', 'market'] },
  creditLimit: { type: 'amount' },
  openBalance: { type: 'amount' },
  currency: { type: 'currency' },
  paymentDays: { type: 'positive' },
};

/** What may follow each state. */
export const states = {
  active: ['blocked', 'closed'],
  blocked: ['active', 'closed'],
  closed: [],
};

export const firstState = 'active';
