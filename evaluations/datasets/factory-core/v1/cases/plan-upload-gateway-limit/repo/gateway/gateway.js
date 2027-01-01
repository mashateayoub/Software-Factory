import { readFileSync } from 'node:fs';

const MB = 1024 * 1024;
const limits = JSON.parse(readFileSync(new URL('./limits.json', import.meta.url), 'utf8'));

const limitFor = (path) => {
  const first = `/${path.split('/')[1]}`;
  return (limits.paths[first] ?? limits.default) * MB;
};

/** Checks a request and hands it to the service. */
export async function send(app, { method, path, headers = {}, body = Buffer.alloc(0) }) {
  if (body.length > limitFor(path)) return { status: 413, body: { error: 'the request is too large' } };
  if (method === 'POST' && !headers['content-type']) return { status: 415, body: { error: 'content-type is missing' } };
  return app.handle({ method, path, headers, body });
}
