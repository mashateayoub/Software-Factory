import { NotFoundError } from './errors.js';
import { checkId, checkReading, checkSettings } from './model.js';
import { load, save } from './store.js';

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export class Registry {
  constructor(file) {
    this.file = file;
    this.data = load(file);
  }

  #need(id) {
    checkId(id);
    if (!Object.hasOwn(this.data.devices, id)) throw new NotFoundError(`there is no device ${id}`);
  }

  list() {
    return Object.keys(this.data.devices).sort(compare).map((id) => this.get(id));
  }

  get(id) {
    this.#need(id);
    return { id, ...this.data.devices[id] };
  }

  put(id, body) {
    checkId(id);
    this.data.devices[id] = checkSettings(body);
    if (!Object.hasOwn(this.data.readings, id)) this.data.readings[id] = [];
    save(this.file, this.data);
    return this.get(id);
  }

  remove(id) {
    this.#need(id);
    delete this.data.devices[id];
    delete this.data.readings[id];
    save(this.file, this.data);
  }

  readings(id) {
    this.#need(id);
    return this.data.readings[id];
  }

  addReading(id, body) {
    return this.addReadings([{ device: id, ...body }])[0];
  }

  /** Add all of them, or none: [{ device, at, value }]. */
  addReadings(rows) {
    const checked = rows.map((row) => {
      this.#need(row.device);
      return { device: row.device, reading: checkReading(row) };
    });
    for (const { device, reading } of checked) {
      this.data.readings[device].push(reading);
      this.data.readings[device].sort((a, b) => compare(a.at, b.at));
    }
    save(this.file, this.data);
    return checked.map((c) => c.reading);
  }

  alerts() {
    const out = [];
    for (const { id, min, max } of this.list())
      for (const { at, value } of this.readings(id))
        if (value < min || value > max) out.push({ device: id, at, value, limit: value < min ? min : max });
    return out.sort((a, b) => compare(a.at, b.at) || compare(a.device, b.device));
  }
}
