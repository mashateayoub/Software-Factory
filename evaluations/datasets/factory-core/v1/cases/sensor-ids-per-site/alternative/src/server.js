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

/** [pattern, { METHOD: (site, parts of the path, request) => [status, body] }] */
const SITE_ROUTES = [
  [/^\/devices$/, { GET: (r) => [200, { items: r.list() }] }],
  [
    /^\/devices\/([^/]+)$/,
    {
      GET: (r, [id]) => [200, r.get(id)],
      PUT: async (r, [id], req) => [200, r.put(id, await readJson(req))],
      DELETE: (r, [id]) => [204, r.remove(id)],
    },
  ],
  [
    /^\/devices\/([^/]+)\/readings$/,
    {
      GET: (r, [id]) => [200, { items: r.readings(id) }],
      POST: async (r, [id], req) => [201, r.addReading(id, await readJson(req))],
    },
  ],
  ];

/** The ones that are not about one site: (registry, parts of the path, request, query). */
const ROUTES = [
  [/^\/sites$/, { GET: (r) => [200, { items: r.sites().map((s) => ({ site: s.name, devices: s.list().length })) }] }],
  [
    /^\/alerts$/,
    { GET: (r, _, req, query) => [200, { items: r.alerts(query.has('site') ? [r.site(query.get('site'))] : undefined) }] },
  ],
];

const find = (routes, path) =>
  routes.map(([pattern, methods]) => ({ match: pattern.exec(path), methods })).find((x) => x.match);

/** The server is not listening yet. */
export function createServer({ file }) {
  const registry = new Registry(file);
  return http.createServer(async (req, res) => {
    try {
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');
      let target = registry;
      let route = find(ROUTES, pathname);
      if (!route) {
        const [, site = MAIN, rest] = /^(?:\/sites\/([^/]+))?(\/.*)$/.exec(pathname);
        route = find(SITE_ROUTES, rest);
        if (route) target = registry.site(decode(site));
      }
      if (!route) return fail(res, 404, 'not_found', `there is no ${pathname}`);
      const handler = Object.hasOwn(route.methods, req.method) && route.methods[req.method];
      if (!handler)
        return fail(res, 405, 'method_not_allowed', `${req.method} is not possible here`, {
          allow: Object.keys(route.methods).join(', '),
        });
      send(res, ...(await handler(target, route.match.slice(1).map(decode), req, searchParams)));
    } catch (e) {
      if (e instanceof InvalidError) return fail(res, 400, 'invalid', e.message);
      if (e instanceof NotFoundError) return fail(res, 404, 'not_found', e.message);
      console.error(e);
      fail(res, 500, 'internal', 'something went wrong');
    }
  });
}
