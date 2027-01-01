export class InvalidSample extends Error {
  /** @param {string[]} fields the members that are wrong, sorted */
  constructor(fields) {
    super(`invalid: ${fields.join(', ')}`);
    this.fields = fields;
  }
}

export class WrongState extends Error {
  constructor(from, to) {
    super(`a sample that is ${from} cannot become ${to}`);
  }
}

const NEXT = { received: ['analysing', 'rejected'], analysing: ['done', 'rejected'], done: [], rejected: [] };
export const STATUSES = Object.keys(NEXT);

const isTime = (text) =>
  typeof text === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) &&
  !Number.isNaN(Date.parse(`${text}Z`)) &&
  new Date(`${text}Z`).toISOString().startsWith(text);

const RULES = {
  point: (v) => typeof v === 'string' && v.trim() !== '' && v.trim().length <= 80,
  takenAt: isTime,
  note: (v) => v === null || (typeof v === 'string' && v.length <= 500),
};

function check(values, allowed, required) {
  const wrong = Object.keys(values).filter((k) => !allowed.includes(k) || !RULES[k](values[k]));
  wrong.push(...required.filter((k) => !Object.hasOwn(values, k)));
  if (wrong.length) throw new InvalidSample(wrong.sort());
}

export class Samples {
  #samples = new Map();
  #last = 0;

  create(values) {
    check(values, ['point', 'takenAt', 'note'], ['point', 'takenAt']);
    const sample = {
      id: `S-${++this.#last}`,
      point: values.point.trim(),
      takenAt: values.takenAt,
      note: values.note ?? null,
      status: 'received',
    };
    this.#samples.set(sample.id, sample);
    return { ...sample };
  }

  get(id) {
    const sample = this.#samples.get(id);
    return sample && { ...sample };
  }

  /** In the order in which they were made. */
  list() {
    return [...this.#samples.values()].map((s) => ({ ...s }));
  }

  /** Changes `point` and `note`; a `note` of null removes it. */
  update(id, changes) {
    check(changes, ['point', 'note'], []);
    const sample = this.#samples.get(id);
    if (Object.hasOwn(changes, 'point')) sample.point = changes.point.trim();
    if (Object.hasOwn(changes, 'note')) sample.note = changes.note;
    return { ...sample };
  }

  move(id, status) {
    if (!STATUSES.includes(status)) throw new InvalidSample(['status']);
    const sample = this.#samples.get(id);
    if (!NEXT[sample.status].includes(status)) throw new WrongState(sample.status, status);
    sample.status = status;
    return { ...sample };
  }
}
