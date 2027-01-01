import { NotFound, RuleError } from './errors.js';

/** Rows in memory. Reads and writes copy, so nobody changes a stored row by accident. */
export class Table {
  #rows = new Map();
  #next = 1;

  constructor(name, prefix, { unique = [] } = {}) {
    this.name = name;
    this.prefix = prefix;
    this.unique = unique;
  }

  insert(values) {
    for (const field of this.unique)
      if (values[field] !== undefined && this.find((r) => r[field] === values[field]).length)
        throw new RuleError('DUPLICATE', `${this.name} with this ${field} already exists`, { field });
    const id = `${this.prefix}${String(this.#next++).padStart(5, '0')}`;
    this.#rows.set(id, { ...values, id });
    return this.get(id);
  }

  get(id) {
    const row = this.#rows.get(id);
    if (!row) throw new NotFound(this.name, id);
    return { ...row };
  }

  update(id, changes) {
    this.#rows.set(id, { ...this.get(id), ...changes, id });
    return this.get(id);
  }

  find(matches = () => true) {
    return [...this.#rows.values()].filter(matches).map((r) => ({ ...r }));
  }
}
