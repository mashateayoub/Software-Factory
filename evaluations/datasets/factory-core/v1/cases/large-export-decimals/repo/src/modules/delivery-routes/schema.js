/** Which truck drives where. */
export const fields = {
  name: { type: 'text' },
  weekday: { type: 'text', oneOf: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] },
  truck: { type: 'text' },
  capacityGrams: { type: 'positive' },
  stops: { type: 'lines' },
};

/** What may follow each state. */
export const states = {
  planned: ['driving', 'dropped'],
  driving: ['finished'],
  finished: ['planned'],
  dropped: [],
};

export const firstState = 'planned';
