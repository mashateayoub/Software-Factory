/** Imports from outside the customs union. */
export const fields = {
  purchaseOrderId: { type: 'text' },
  declaredOn: { type: 'date' },
  tariffCode: { type: 'text' },
  goodsValue: { type: 'amount' },
  currency: { type: 'currency' },
  dutyEurCents: { type: 'amount' },
  rateBp: { type: 'integer' },
};

/** What may follow each state. */
export const states = {
  declared: ['inspected', 'released'],
  inspected: ['released', 'seized'],
  released: [],
  seized: [],
};

export const firstState = 'declared';
