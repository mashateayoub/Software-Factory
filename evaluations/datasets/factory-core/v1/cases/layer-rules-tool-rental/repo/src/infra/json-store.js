import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertRentalStore } from '../app/ports/rental-store.js';

const read = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback);

/** Keeps everything in three JSON files. Enough for one shop. */
export class JsonStore {
  constructor(folder) {
    this.folder = folder;
    this.tools = read(join(folder, 'tools.json'), []);
    this.customers = read(join(folder, 'customers.json'), []);
    this.saved = new Map(read(join(folder, 'rentals.json'), []).map((r) => [r.id, r]));
    assertRentalStore(this);
  }
  tool(code) {
    return this.tools.find((t) => t.code === code);
  }
  customer(id) {
    return this.customers.find((c) => c.id === id);
  }
  rentals() {
    return [...this.saved.values()];
  }
  save(rental) {
    this.saved.set(rental.id, rental);
    mkdirSync(this.folder, { recursive: true });
    writeFileSync(join(this.folder, 'rentals.json'), JSON.stringify(this.rentals(), null, 2));
  }
}
