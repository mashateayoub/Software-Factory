import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** A log in a file, one JSON object per line. */
export class FileLog {
  #path;

  constructor(path) {
    this.#path = path;
  }

  read() {
    if (!existsSync(this.#path)) return [];
    return readFileSync(this.#path, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }

  append(event) {
    mkdirSync(dirname(this.#path), { recursive: true });
    appendFileSync(this.#path, `${JSON.stringify(event)}\n`);
  }
}

/** A log that is gone when the program ends. For tests. */
export class MemoryLog {
  #lines;

  constructor(events = []) {
    this.#lines = events.map((e) => JSON.stringify(e));
  }

  read() {
    return this.#lines.map((line) => JSON.parse(line));
  }

  append(event) {
    this.#lines.push(JSON.stringify(event));
  }
}
