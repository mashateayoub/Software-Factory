import { randomBytes } from 'node:crypto';

const LINK_LIFETIME_MS = 15 * 60 * 1000;
const newId = () => randomBytes(32).toString('base64url');

/** The store for tests and for development. */
export class MemoryStore {
  #members;
  #links = new Map();
  #sessions = new Map();
  #now;

  constructor({ members = [], now = Date.now } = {}) {
    this.#members = new Set(members);
    this.#now = now;
  }

  async isMember(email) {
    return this.#members.has(email);
  }

  /** A new token for a sign-in link. */
  async createLink(email) {
    const token = newId();
    this.#links.set(token, { email, expiresAt: this.#now() + LINK_LIFETIME_MS });
    return token;
  }

  /** Uses up a token and starts a session, in one step. Null when the token is unknown, used or too old. */
  async exchange(token) {
    const link = this.#links.get(token);
    this.#links.delete(token);
    if (!link || link.expiresAt <= this.#now()) return null;
    const sessionId = newId();
    this.#sessions.set(sessionId, { email: link.email });
    return sessionId;
  }

  async memberOf(sessionId) {
    return this.#sessions.get(sessionId)?.email ?? null;
  }
}
