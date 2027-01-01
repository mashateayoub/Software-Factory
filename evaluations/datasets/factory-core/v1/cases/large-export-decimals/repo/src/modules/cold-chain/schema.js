/** Temperatures in the trucks. */
export const fields = {
  truck: { type: 'text' },
  checkedOn: { type: 'date' },
  compartment: { type: 'text', oneOf: ['cool', 'frozen'] },
  tenthsCelsius: { type: 'integer' },
};

/** What may follow each state. */
export const states = {
  recorded: ['reviewed'],
  reviewed: [],
};

export const firstState = 'recorded';
