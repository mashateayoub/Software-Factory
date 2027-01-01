/** What we sell. */
export const fields = {
  name: { type: 'text' },
  unit: { type: 'text', oneOf: ['piece', 'crate', 'kilo'] },
  netGrams: { type: 'positive' },
  shelfLifeDays: { type: 'positive' },
  storage: { type: 'text', oneOf: ['dry', 'cool', 'frozen'] },
  supplierId: { type: 'text' },
};

/** What may follow each state. */
export const states = {
  listed: ['delisted'],
  delisted: ['listed'],
};

export const firstState = 'listed';
