/** Money back for damaged, late or wrong goods. */
export const fields = {
  invoiceId: { type: 'text' },
  reason: { type: 'text', oneOf: ['damaged', 'late', 'wrong-goods', 'goodwill'] },
  amount: { type: 'amount' },
  currency: { type: 'currency' },
  issuedOn: { type: 'date' },
};

/** What may follow each state. */
export const states = {
  draft: ['approved', 'dropped'],
  approved: ['settled'],
  settled: [],
  dropped: [],
};

export const firstState = 'draft';
