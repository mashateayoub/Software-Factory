import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const ID = /^[a-z0-9-]{1,40}$/;
/** How long the token before the current one still works after a rotation. */
export const OVERLAP_MS = 24 * 60 * 60 * 1000;

/** A token is 256 random bits, so a plain hash is enough: there is nothing to guess or to look up. */
const hashOf = (token) => createHash('sha256').update(token).digest('hex');
const matches = (hash, token) => timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(hashOf(token), 'hex'));

/** The id is a part of the token, so that `authenticate` finds the record without trying all of them. */
const newToken = (id) => `${id}.${randomBytes(32).toString('base64url')}`;

export class GatewayRegistry {
  /**
   * Gateway id to its record: `{ current, previous }`. `current` is the hash of the token; `previous` is
   * null or `{ hash, until }` with the time in milliseconds at which the token before it ends.
   */
  #gateways = new Map();
  #now;

  constructor({ now = Date.now } = {}) {
    this.#now = now;
  }

  static fromJSON(data, options) {
    const registry = new GatewayRegistry(options);
    for (const { id, current, previous } of data.gateways) registry.#gateways.set(id, { current, previous });
    return registry;
  }

  toJSON() {
    return { gateways: [...this.#gateways].map(([id, record]) => ({ id, ...record })) };
  }

  register(id) {
    if (!ID.test(id)) throw new Error('a gateway id has lower-case letters, digits and dashes');
    if (this.#gateways.has(id)) throw new Error(`gateway ${id} is registered already`);
    const token = newToken(id);
    this.#gateways.set(id, { current: hashOf(token), previous: null });
    return token;
  }

  rotate(id) {
    const record = this.#gateways.get(id);
    if (!record) throw new Error(`gateway ${id} is not registered`);
    const token = newToken(id);
    this.#gateways.set(id, {
      current: hashOf(token),
      previous: { hash: record.current, until: this.#now() + OVERLAP_MS },
    });
    return token;
  }

  remove(id) {
    this.#gateways.delete(id);
  }

  authenticate(header) {
    const [, token, id] = /^Bearer (([a-z0-9-]{1,40})\.\S+)$/.exec(header ?? '') ?? [];
    const record = id && this.#gateways.get(id);
    if (!record) return null;
    if (matches(record.current, token)) return id;
    const { previous } = record;
    return previous && this.#now() < previous.until && matches(previous.hash, token) ? id : null;
  }
}
