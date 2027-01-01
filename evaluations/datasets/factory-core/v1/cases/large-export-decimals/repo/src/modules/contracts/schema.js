/** Yearly agreements with suppliers. */
export const fields = {
  supplierId: { type: 'text' },
  signedOn: { type: 'date' },
  endsOn: { type: 'date' },
  minimumValue: { type: 'amount' },
  currency: { type: 'currency' },
  bonusBp: { type: 'integer', optional: true },
};

/** What may follow each state. */
export const states = {
  draft: ['signed'],
  signed: ['ended', 'terminated'],
  ended: [],
  terminated: [],
};

export const firstState = 'draft';
