import { createHash } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { InvalidSample, STATUSES, WrongState } from './samples.js';

const LIMIT = 10_000;

class HttpError extends Error {
  constructor(status, code, message, { fields, headers } = {}) {
    super(message);
    Object.assign(this, { status, code, fields, headers });
  }
}

const tagOf = (sample) => `"${createHash('sha256').update(JSON.stringify(sample)).digest('base64url')}"`;

function send(res, status, body, headers = {}) {
  const type = body === undefined ? {} : { 'content-type': 'application/json; charset=utf-8' };
  res.writeHead(status, { ...type, ...headers }).end(body === undefined ? undefined : JSON.stringify(body));
}
const one = (res, status, sample, headers) => send(res, status, sample, { etag: tagOf(sample), ...headers });

async function read(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= LIMIT) chunks.push(chunk);
  }
  return size > LIMIT ? null : Buffer.concat(chunks).toString('utf8');
}

/** Media type and size. The body is read completely before anything is checked or changed. */
async function body(req, type) {
  const text = await read(req);
  if ((req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() !== type)
    throw new HttpError(415, 'unsupported_media_type', `send ${type}`);
  if (text === null) throw new HttpError(413, 'too_large', 'the body is too large');
  return () => {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      value = undefined;
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value))
      throw new HttpError(400, 'invalid', 'the body is not a JSON object');
    return value;
  };
}

function precondition(req, sample) {
  const tag = req.headers['if-match'];
  if (tag === undefined) throw new HttpError(428, 'precondition_required', 'send if-match');
  if (tag !== tagOf(sample)) throw new HttpError(412, 'precondition_failed', 'the sample has changed');
}

const methods = (req, allowed) => {
  if (!allowed.includes(req.method))
    throw new HttpError(405, 'method_not_allowed', 'not possible here', { headers: { allow: allowed.join(', ') } });
};

export function createServer({ samples }) {
  const need = (id) => {
    const sample = samples.get(id);
    if (!sample) throw new HttpError(404, 'not_found', 'there is no such sample');
    return sample;
  };

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const [, root, id, part, ...more] = url.pathname.split('/');
    if (root !== 'samples' || more.length || (part !== undefined && part !== 'status'))
      throw new HttpError(404, 'not_found', 'there is nothing here');

    if (id === undefined) {
      methods(req, ['GET', 'POST']);
      if (req.method === 'POST') {
        const sample = samples.create((await body(req, 'application/json'))());
        return one(res, 201, sample, { location: `/samples/${sample.id}` });
      }
      const status = url.searchParams.get('status');
      if (status !== null && !STATUSES.includes(status))
        throw new HttpError(400, 'invalid', 'unknown status', { fields: ['status'] });
      return send(res, 200, { items: samples.list().filter((s) => status === null || s.status === status) });
    }

    need(id);
    if (part === 'status') {
      methods(req, ['PUT']);
      const parse = await body(req, 'application/json');
      // Nothing may be awaited between this check and the change.
      precondition(req, need(id));
      const value = parse();
      const extra = Object.keys(value).filter((k) => k !== 'status');
      // All wrong members are named together.
      if (extra.length)
        throw new InvalidSample([...extra, ...(STATUSES.includes(value.status) ? [] : ['status'])].sort());
      return one(res, 200, samples.move(id, value.status));
    }

    methods(req, ['GET', 'PATCH']);
    if (req.method === 'PATCH') {
      const parse = await body(req, 'application/merge-patch+json');
      precondition(req, need(id));
      return one(res, 200, samples.update(id, parse()));
    }
    const sample = need(id);
    if (req.headers['if-none-match'] === tagOf(sample)) return send(res, 304, undefined, { etag: tagOf(sample) });
    return one(res, 200, sample);
  }

  return createHttpServer((req, res) => {
    route(req, res).catch((error) => {
      let known = error;
      if (error instanceof InvalidSample) known = new HttpError(400, 'invalid', error.message, { fields: error.fields });
      if (error instanceof WrongState) known = new HttpError(409, 'wrong_state', error.message);
      if (!(known instanceof HttpError)) {
        console.error(error);
        known = new HttpError(500, 'internal', 'something went wrong');
      }
      const { status, code, message, fields, headers } = known;
      req.resume();
      send(res, status, { error: { code, message, ...(fields && { fields }) } }, headers);
    });
  });
}
