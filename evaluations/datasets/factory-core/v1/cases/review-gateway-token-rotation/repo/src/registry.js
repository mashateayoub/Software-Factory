import { randomBytes } from 'node:crypto';

const ID = /^[a-z0-9-]{1,40}$/;

export class GatewayRegistry {
  /** Gateway id to its record: `{ token }`. */
  #gateways = new Map();

  static fromJSON(data) {
    const registry = new GatewayRegistry();
    for (const { id, ...record } of data.gateways) registry.#gateways.set(id, record);
    return registry;
  }

  toJSON() {
    return { gateways: [...this.#gateways].map(([id, record]) => ({ id, ...record })) };
  }

  register(id) {
    if (!ID.test(id)) throw new Error('a gateway id has lower-case letters, digits and dashes');
    if (this.#gateways.has(id)) throw new Error(`gateway ${id} is registered already`);
    const token = randomBytes(32).toString('base64url');
    this.#gateways.set(id, { token });
    return token;
  }

  remove(id) {
    this.#gateways.delete(id);
  }

  authenticate(header) {
    const [, token] = /^Bearer (\S+)$/.exec(header ?? '') ?? [];
    if (!token) return null;
    for (const [id, record] of this.#gateways) if (record.token === token) return id;
    return null;
  }
}
