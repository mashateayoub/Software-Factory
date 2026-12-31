import { createServer as createHttpServer } from 'node:http';

const STATUS = {
  invalid_json: 400,
  invalid_query: 400,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  too_large: 413,
  unsupported_media_type: 415,
  validation_failed: 422,
  idempotency_key_reused: 422,
  internal: 500,
};

/** One text for all spellings of the same JSON value. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical)}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)}}`;
  return JSON.stringify(value);
}

/** One request and its answer. Every method that answers returns the response. */
class Exchange {
  constructor(app, req, res) {
    Object.assign(this, { calendar: app.calendar, answers: app.answers, req, res });
    this.url = new URL(req.url, 'http://api.invalid');
  }

  json(status, value, headers = {}) {
    for (const [name, v] of Object.entries(headers)) this.res.setHeader(name, v);
    this.res.setHeader('Content-Type', 'application/json; charset=utf-8');
    this.res.statusCode = status;
    return this.res.end(typeof value === 'string' ? value : JSON.stringify(value));
  }

  refuse(code, message, field) {
    return this.json(STATUS[code], { error: field ? { code, message, field } : { code, message } });
  }

  handle() {
    const [, collection, id, ...rest] = this.url.pathname.split('/');
    if (collection !== 'bookings' || id === '' || rest.length) return this.refuse('not_found', 'no such address');
    const allowed = id === undefined ? { GET: () => this.list(), POST: () => this.create() } : { GET: () => this.read(id), DELETE: () => this.cancel(id) };
    const action = new Map(Object.entries(allowed)).get(this.req.method);
    if (action) return action();
    this.res.setHeader('Allow', Object.keys(allowed).join(', '));
    return this.refuse('method_not_allowed', `${this.req.method} does not work here`);
  }

  read(id) {
    const booking = this.calendar.get(id);
    return booking ? this.json(200, booking) : this.refuse('not_found', 'no such booking');
  }

  cancel(id) {
    if (!this.calendar.cancel(id)) return this.refuse('not_found', 'no such booking');
    this.res.statusCode = 204;
    return this.res.end();
  }

  list() {
    const query = Object.fromEntries(this.url.searchParams);
    const { room, limit = '20', cursor, ...unknown } = query;
    const [extra] = Object.keys(unknown);
    if (extra) return this.refuse('invalid_query', 'unknown parameter', extra);
    if (!/^([1-9]\d?|100)$/.test(limit)) return this.refuse('invalid_query', 'limit is 1 to 100', 'limit');
    // A cursor is the first moment and id that may follow, e.g. 2026-06-01T09:00~bk-000004.
    if (cursor !== undefined && !/^\d{4}-\d\d-\d\dT\d\d:\d\d~.+$/.test(cursor))
      return this.refuse('invalid_query', 'not a cursor', 'cursor');

    const place = (b) => `${b.from}~${b.id}`;
    const page = [];
    let last = null;
    for (const booking of this.calendar.all()) {
      if (room !== undefined && booking.room !== room) continue;
      if (cursor !== undefined && place(booking) <= cursor) continue;
      if (page.length === Number(limit)) return this.json(200, { items: page, nextCursor: last });
      page.push(booking);
      last = place(booking);
    }
    return this.json(200, { items: page, nextCursor: null });
  }

  create() {
    if (!/^application\/json\s*(;|$)/i.test(this.req.headers['content-type'] ?? ''))
      return this.refuse('unsupported_media_type', 'application/json only');
    let received = Buffer.alloc(0);
    let bytes = 0;
    this.req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes <= 16_384) received = Buffer.concat([received, chunk]);
    });
    this.req.on('end', () => (bytes > 16_384 ? this.refuse('too_large', '16 KiB at most') : this.book(received)));
  }

  book(received) {
    let wanted;
    try {
      wanted = JSON.parse(received);
    } catch {
      return this.refuse('invalid_json', 'cannot read the body');
    }
    if (Object.prototype.toString.call(wanted) !== '[object Object]')
      return this.refuse('validation_failed', 'an object is needed');
    const key = this.req.headers['idempotency-key'];
    const fingerprint = canonical(wanted);
    if (key !== undefined && this.answers.has(key)) {
      const known = this.answers.get(key);
      if (known.fingerprint !== fingerprint) return this.refuse('idempotency_key_reused', 'the key belongs to another request');
      return this.json(201, known.text, { Location: known.location, 'Idempotent-Replay': 'true' });
    }
    let booking;
    try {
      booking = this.calendar.book(wanted);
    } catch (e) {
      if (e.code === 'conflict') return this.refuse('conflict', e.message);
      if (e.code === 'invalid') return this.refuse('validation_failed', e.message, e.field);
      console.error(e);
      return this.refuse('internal', 'something went wrong');
    }
    const text = JSON.stringify(booking);
    const location = `/bookings/${booking.id}`;
    if (key !== undefined) this.answers.set(key, { fingerprint, text, location });
    return this.json(201, text, { Location: location });
  }
}

/** The server is not listening yet. */
export function createServer({ calendar }) {
  const app = { calendar, answers: new Map() };
  return createHttpServer((req, res) => void new Exchange(app, req, res).handle());
}
