import http from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { CalendarError } from './calendar.js';

const MAX_BODY = 16 * 1024;

class HttpError extends Error {
  constructor(status, code, message, { field, headers } = {}) {
    super(message);
    Object.assign(this, { status, code, field, headers });
  }
}
const badQuery = (field, message) => new HttpError(400, 'invalid_query', message, { field });

/** The server is not listening yet. */
export function createServer({ calendar }) {
  /** Successful requests by Idempotency-Key: { request, answer }. */
  const remembered = new Map();

  const routes = [
    { pattern: /^\/bookings$/, methods: { GET: list, POST: create } },
    { pattern: /^\/bookings\/([^/]+)$/, methods: { GET: read, DELETE: cancel } },
  ];

  function list({ query }) {
    const { room, limit, after } = parseListQuery(query);
    const items = calendar.all().filter((b) => (room === null || b.room === room) && (!after || follows(b, after)));
    const page = items.slice(0, limit);
    return { status: 200, body: { items: page, nextCursor: items.length > limit ? toCursor(page.at(-1)) : null } };
  }

  async function create({ req }) {
    const body = await readObject(req);
    // From here on nothing waits, so two requests with one key cannot both make a booking.
    const key = req.headers['idempotency-key'];
    const earlier = key === undefined ? undefined : remembered.get(key);
    if (earlier) {
      if (!isDeepStrictEqual(earlier.request, body))
        throw new HttpError(422, 'idempotency_key_reused', 'this Idempotency-Key was used with another body');
      return { ...earlier.answer, headers: { ...earlier.answer.headers, 'idempotent-replay': 'true' } };
    }
    const booking = calendar.book(body);
    const answer = { status: 201, body: booking, headers: { location: `/bookings/${booking.id}` } };
    if (key !== undefined) remembered.set(key, { request: body, answer });
    return answer;
  }

  function read({ id }) {
    const booking = calendar.get(id);
    if (!booking) throw new HttpError(404, 'not_found', `there is no booking ${id}`);
    return { status: 200, body: booking };
  }

  function cancel({ id }) {
    if (!calendar.cancel(id)) throw new HttpError(404, 'not_found', `there is no booking ${id}`);
    return { status: 204 };
  }

  async function answer(req) {
    const url = new URL(req.url, 'http://localhost');
    for (const { pattern, methods } of routes) {
      const match = pattern.exec(url.pathname);
      if (!match) continue;
      if (!Object.hasOwn(methods, req.method)) {
        const allow = Object.keys(methods).join(', ');
        throw new HttpError(405, 'method_not_allowed', `possible here: ${allow}`, { headers: { allow } });
      }
      return methods[req.method]({ req, id: match[1], query: url.searchParams });
    }
    throw new HttpError(404, 'not_found', `there is no ${url.pathname}`);
  }

  return http.createServer(async (req, res) => {
    let result;
    try {
      result = await answer(req);
    } catch (e) {
      result = toError(e);
    }
    const { status, body, headers = {} } = result;
    if (body === undefined) return res.writeHead(status, headers).end();
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers }).end(JSON.stringify(body));
  });
}

function toError(e) {
  if (e instanceof CalendarError)
    e = e.code === 'conflict'
        ? new HttpError(409, 'conflict', e.message)
        : new HttpError(422, 'validation_failed', e.message, { field: e.field });
  if (!(e instanceof HttpError)) {
    console.error(e);
    e = new HttpError(500, 'internal', 'something went wrong');
  }
  return { status: e.status, headers: e.headers, body: { error: { code: e.code, message: e.message, field: e.field } } };
}

async function readObject(req) {
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw new HttpError(415, 'unsupported_media_type', 'send application/json');
  const chunks = [];
  let size = 0;
  // Read to the end also when it is too much: closing early could lose the answer.
  for await (const chunk of req) if ((size += chunk.length) <= MAX_BODY) chunks.push(chunk);
  if (size > MAX_BODY) throw new HttpError(413, 'too_large', `a body has at most ${MAX_BODY} bytes`);
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_json', 'the body is not JSON');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body))
    throw new HttpError(422, 'validation_failed', 'the body must be a JSON object');
  return body;
}

function parseListQuery(query) {
  for (const name of query.keys())
    if (!['room', 'limit', 'cursor'].includes(name)) throw badQuery(name, `there is no parameter ${name}`);
  const limit = query.get('limit') ?? '20';
  if (!/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > 100)
    throw badQuery('limit', 'limit is a whole number from 1 to 100');
  const cursor = query.get('cursor');
  return { room: query.get('room'), limit: Number(limit), after: cursor === null ? null : fromCursor(cursor) };
}

/*
 * A cursor holds the place in the order, start and id, of the last booking of a page. So it still works
 * when that booking is gone.
 */
const toCursor = ({ from, id }) => Buffer.from(JSON.stringify([from, id])).toString('base64url');
function fromCursor(text) {
  try {
    const value = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
    // A text of two letters would destructure like a pair, so the shape is checked first.
    if (Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === 'string'))
      return { from: value[0], id: value[1] };
  } catch {
    // falls through
  }
  throw badQuery('cursor', 'this is not a cursor');
}
const follows = (b, after) => b.from > after.from || (b.from === after.from && b.id > after.id);
