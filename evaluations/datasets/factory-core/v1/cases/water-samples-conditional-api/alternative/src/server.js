import { createServer as createHttpServer } from 'node:http';
import { InvalidSample, STATUSES, WrongState } from './samples.js';

const problem = (status, code, extra = {}) => ({ status, body: { error: { code, message: code, ...extra.error } }, headers: extra.headers });
const invalid = (fields) => problem(400, 'invalid', { error: fields && { fields } });

const collect = (req) =>
  new Promise((resolve, reject) => {
    let parts = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 10_000) parts = [];
      else parts.push(chunk);
    });
    req.on('end', () => resolve({ size, text: Buffer.concat(parts).toString() }));
    req.on('error', reject);
  });

const object = (text) => {
  try {
    const value = JSON.parse(text);
    return value && value.constructor === Object ? value : null;
  } catch {
    return null;
  }
};

/** A counter for each sample instead of a hash of its content. */
export function createServer({ samples }) {
  const versions = new Map();
  const tag = (id) => `"${id}.${versions.get(id) ?? 0}"`;
  const found = (sample, status = 200, headers = {}) => ({ status, body: sample, headers: { etag: tag(sample.id), ...headers } });
  const changed = (sample) => {
    versions.set(sample.id, (versions.get(sample.id) ?? 0) + 1);
    return found(sample);
  };

  const collection = {
    GET: ({ query }) => {
      const wanted = query.get('status');
      if (wanted !== null && !STATUSES.includes(wanted)) return invalid(['status']);
      return { status: 200, body: { items: samples.list().filter((s) => !wanted || s.status === wanted) } };
    },
    POST: {
      type: 'application/json',
      run: ({ value }) => {
        const sample = samples.create(value);
        return found(sample, 201, { location: `/samples/${sample.id}` });
      },
    },
  };
  const item = {
    GET: ({ id, req }) =>
      req.headers['if-none-match'] === tag(id) ? { status: 304, headers: { etag: tag(id) } } : found(samples.get(id)),
    PATCH: { type: 'application/merge-patch+json', locked: true, run: ({ id, value }) => changed(samples.update(id, value)) },
  };
  const status = {
    PUT: {
      type: 'application/json',
      locked: true,
      run: ({ id, value: { status: next, ...rest } }) =>
        Object.keys(rest).length
          ? invalid([...Object.keys(rest), ...(STATUSES.includes(next) ? [] : ['status'])].sort())
          : changed(samples.move(id, next)),
    },
  };
  const routes = [
    [/^\/samples$/, collection],
    [/^\/samples\/([^/]+)$/, item],
    [/^\/samples\/([^/]+)\/status$/, status],
  ];

  async function answer(req) {
    const url = new URL(req.url, 'http://localhost');
    const route = routes.find(([pattern]) => pattern.test(url.pathname));
    if (!route) return problem(404, 'not_found');
    const id = route[0].exec(url.pathname)[1];
    if (id !== undefined && !samples.get(id)) return problem(404, 'not_found');
    const action = route[1][req.method];
    if (!action) return problem(405, 'method_not_allowed', { headers: { allow: Object.keys(route[1]).join(', ') } });
    const query = url.searchParams;
    if (typeof action === 'function') return action({ id, req, query });

    const { size, text } = await collect(req);
    const type = String(req.headers['content-type']).split(';')[0].trim();
    if (type !== action.type) return problem(415, 'unsupported_media_type');
    if (size > 10_000) return problem(413, 'too_large');
    if (action.locked) {
      if (!('if-match' in req.headers)) return problem(428, 'precondition_required');
      if (req.headers['if-match'] !== tag(id)) return problem(412, 'precondition_failed');
    }
    const value = object(text);
    return value ? action.run({ id, value }) : invalid();
  }

  return createHttpServer(async (req, res) => {
    let result;
    try {
      result = await answer(req);
    } catch (error) {
      if (error instanceof InvalidSample) result = invalid(error.fields);
      else if (error instanceof WrongState) result = problem(409, 'wrong_state');
      else result = problem(500, 'internal');
    }
    req.resume();
    const headers = { ...result.headers };
    if (result.body) headers['content-type'] = 'application/json; charset=utf-8';
    res.writeHead(result.status, headers);
    res.end(result.body && JSON.stringify(result.body));
  });
}
