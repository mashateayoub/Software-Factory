/** Deposits on crates that partners bring back. */
export const fields = {
  partnerId: { type: 'text' },
  crates: { type: 'positive' },
  deposit: { type: 'amount' },
  currency: { type: 'currency' },
  handedOutOn: { type: 'date' },
};

/** What may follow each state. */
export const states = {
  out: ['returned', 'lost'],
  returned: [],
  lost: [],
};

export const firstState = 'out';
