import { NotFoundError } from './errors.js';
import { checkId, checkReading, checkSettings, checkSite } from './model.js';
import { load, save } from './store.js';

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const bySiteAndId = (a, b) => compare(a.site, b.site) || compare(a.id, b.id);
/** A device without its readings. */
const view = ({ readings: _, ...device }) => device;

/** A device is identified by its site and its id together. */
export class Registry {
  #devices;

  constructor(file) {
    this.file = file;
    this.#devices = load(file);
  }

  #find(site, id) {
    checkSite(site);
    checkId(id);
    return this.#devices.find((d) => d.site === site && d.id === id);
  }

  #need(site, id) {
    const device = this.#find(site, id);
    if (!device) throw new NotFoundError(`there is no device ${id} at ${site}`);
    return device;
  }

  #save() {
    save(this.file, this.#devices);
  }

  /** The devices of one site, or of all sites. */
  list(site) {
    if (site !== undefined) checkSite(site);
    return this.#devices.filter((d) => site === undefined || d.site === site).sort(bySiteAndId).map(view);
  }

  sites() {
    const counts = new Map();
    for (const { site } of this.list()) counts.set(site, (counts.get(site) ?? 0) + 1);
    return [...counts].map(([site, devices]) => ({ site, devices }));
  }

  get(site, id) {
    return view(this.#need(site, id));
  }

  put(site, id, body) {
    const existing = this.#find(site, id);
    const settings = checkSettings(body);
    if (existing) Object.assign(existing, settings);
    else this.#devices.push({ site, id, ...settings, readings: [] });
    this.#save();
    return this.get(site, id);
  }

  remove(site, id) {
    this.#devices.splice(this.#devices.indexOf(this.#need(site, id)), 1);
    this.#save();
  }

  readings(site, id) {
    return this.#need(site, id).readings;
  }

  addReading(site, id, body) {
    return this.addReadings([{ ...body, site, device: id }])[0];
  }

  /** Add all of them, or none: [{ site, device, at, value }]. */
  addReadings(rows) {
    const checked = rows.map((row) => ({ readings: this.readings(row.site, row.device), reading: checkReading(row) }));
    for (const { readings, reading } of checked) {
      readings.push(reading);
      readings.sort((a, b) => compare(a.at, b.at));
    }
    this.#save();
    return checked.map((c) => c.reading);
  }

  /** Of one site, or of all sites. */
  alerts(site) {
    const out = [];
    // The list is by site and id, and sorting by time keeps that order for equal times.
    for (const { site: at, id, min, max } of this.list(site))
      for (const r of this.readings(at, id))
        if (r.value < min || r.value > max)
          out.push({ site: at, device: id, at: r.at, value: r.value, limit: r.value < min ? min : max });
    return out.sort((a, b) => compare(a.at, b.at));
  }
}
