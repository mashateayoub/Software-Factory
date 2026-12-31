import http from 'node:http';
import { InvalidError, NotFoundError } from './errors.js';
import { MAIN } from './model.js';
import { Registry } from './registry.js';

async function readJson(req) {
  let text = '';
  for await (const chunk of req.setEncoding('utf8')) text += chunk;
  try {
    return JSON.parse(text);
  } catch {
    throw new InvalidError('the body is not JSON');
  }
}

function send(res, status, body, headers = {}) {
  if (body === undefined) return res.writeHead(status, headers).end();
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers }).end(JSON.stringify(body));
}
const fail = (res, status, code, message, headers) => send(res, status, { error: { code, message } }, headers);

function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new InvalidError(`not a valid address: ${part}`);
  }
}

/** [pattern, { METHOD: (registry, parts of the path, request, query) => [status, body] }]. Without a site, it is main. */
const ROUTES = [
  [/^\/sites$/, { GET: (r) => [200, { items: r.sites() }] }],
  [/^(?:\/sites\/([^/]+))?\/devices$/, { GET: (r, [site = MAIN]) => [200, { items: r.list(site) }] }],
  [
    /^(?:\/sites\/([^/]+))?\/devices\/([^/]+)$/,
    {
      GET: (r, [site = MAIN, id]) => [200, r.get(site, id)],
      PUT: async (r, [site = MAIN, id], req) => [200, r.put(site, id, await readJson(req))],
      DELETE: (r, [site = MAIN, id]) => [204, r.remove(site, id)],
    },
  ],
  [
    /^(?:\/sites\/([^/]+))?\/devices\/([^/]+)\/readings$/,
    {
      GET: (r, [site = MAIN, id]) => [200, { items: r.readings(site, id) }],
      POST: async (r, [site = MAIN, id], req) => [201, r.addReading(site, id, await readJson(req))],
    },
  ],
  [/^\/alerts$/, { GET: (r, _, req, query) => [200, { items: r.alerts(query.get('site') ?? undefined) }] }],
];

/** The server is not listening yet. */
export function createServer({ file }) {
  const registry = new Registry(file);
  return http.createServer(async (req, res) => {
    try {
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');
      const route = ROUTES.map(([pattern, methods]) => ({ match: pattern.exec(pathname), methods })).find((x) => x.match);
      if (!route) return fail(res, 404, 'not_found', `there is no ${pathname}`);
      const handler = Object.hasOwn(route.methods, req.method) && route.methods[req.method];
      if (!handler)
        return fail(res, 405, 'method_not_allowed', `${req.method} is not possible here`, {
          allow: Object.keys(route.methods).join(', '),
        });
      send(res, ...(await handler(registry, route.match.slice(1).map((p) => p && decode(p)), req, searchParams)));
    } catch (e) {
      if (e instanceof InvalidError) return fail(res, 400, 'invalid', e.message);
      if (e instanceof NotFoundError) return fail(res, 404, 'not_found', e.message);
      console.error(e);
      fail(res, 500, 'internal', 'something went wrong');
    }
  });
}
