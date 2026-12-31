import { NotFoundError } from './errors.js';
import { MAIN, checkId, checkReading, checkSettings, checkSite } from './model.js';
import { load, save } from './store.js';

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** All sites of one data file. */
export class Registry {
  #file;
  #data;

  constructor(file) {
    this.#file = file;
    this.#data = load(file);
  }

  /** The devices of one site. Nothing is stored for a site before it has a device. */
  site(name) {
    checkSite(name);
    const { sites } = this.#data;
    const data =
      name === MAIN ? this.#data : Object.hasOwn(sites, name) ? sites[name] : { devices: {}, readings: {} };
    return new Site(name, data, () => {
      if (name !== MAIN) sites[name] = data;
      save(this.#file, this.#data);
    });
  }

  /** The sites with at least one device, by name. */
  sites() {
    return [MAIN, ...Object.keys(this.#data.sites)]
      .sort(compare)
      .map((name) => this.site(name))
      .filter((site) => site.list().length);
  }

  /** Add all of them, or none: [{ site, device, at, value }]. */
  addReadings(rows) {
    const checked = rows.map((row) => this.site(row.site).prepare(row.device, row));
    for (const add of checked) add();
    save(this.#file, this.#data);
    return checked.length;
  }

  alerts(sites = this.sites()) {
    return sites
      .flatMap((site) => site.alerts())
      .sort((a, b) => compare(a.at, b.at) || compare(a.site, b.site) || compare(a.device, b.device));
  }
}

class Site {
  constructor(name, data, save) {
    this.name = name;
    this.data = data;
    this.save = save;
  }

  #need(id) {
    checkId(id);
    if (!Object.hasOwn(this.data.devices, id)) throw new NotFoundError(`there is no device ${id} at ${this.name}`);
  }

  list() {
    return Object.keys(this.data.devices).sort(compare).map((id) => this.get(id));
  }

  get(id) {
    this.#need(id);
    return { site: this.name, id, ...this.data.devices[id] };
  }

  put(id, body) {
    checkId(id);
    this.data.devices[id] = checkSettings(body);
    if (!Object.hasOwn(this.data.readings, id)) this.data.readings[id] = [];
    this.save();
    return this.get(id);
  }

  remove(id) {
    this.#need(id);
    delete this.data.devices[id];
    delete this.data.readings[id];
    this.save();
  }

  readings(id) {
    this.#need(id);
    return this.data.readings[id];
  }

  addReading(id, body) {
    const reading = this.prepare(id, body)();
    this.save();
    return reading;
  }

  /** Check a reading; the result is a function that adds it. */
  prepare(id, body) {
    const readings = this.readings(id);
    const reading = checkReading(body);
    return () => {
      readings.push(reading);
      readings.sort((a, b) => compare(a.at, b.at));
      return reading;
    };
  }

  alerts() {
    const out = [];
    for (const { id, min, max } of this.list())
      for (const { at, value } of this.readings(id))
        if (value < min || value > max) out.push({ site: this.name, device: id, at, value, limit: value < min ? min : max });
    return out;
  }
}
