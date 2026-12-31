/** Farms, importers and producers we buy from. */
export const fields = {
  name: { type: 'text' },
  country: { type: 'text' },
  currency: { type: 'currency' },
  creditLimit: { type: 'amount' },
  deliveryDays: { type: 'positive' },
  organic: { type: 'flag', optional: true },
};

/** What may follow each state. */
export const states = {
  applied: ['approved', 'rejected'],
  approved: ['paused'],
  paused: ['approved', 'rejected'],
  rejected: [],
};

export const firstState = 'applied';
