import { createAuth } from './auth.js';

/** The handler behind the HTTP server: ({ method, path, headers, body }) => { status, body }. */
export function createApp({ members, doors = [], now = Date.now }) {
  const auth = createAuth({ members, now });
  const opened = [];

  const answer = ({ method, path, headers = {}, body = {} }) => {
    if (method === 'POST' && path === '/login') {
      const token = auth.login(body.name, body.pin);
      return token ? { status: 200, body: { token } } : { status: 401, body: { error: 'wrong name or PIN' } };
    }
    const person = auth.who(headers);
    if (!person) return { status: 401, body: { error: 'sign in first' } };
    if (method === 'GET' && path === '/me') return { status: 200, body: person };
    if (method === 'POST' && path === '/logout') {
      auth.logout(headers);
      return { status: 204 };
    }
    const door = /^\/doors\/([a-z0-9-]+)\/open$/.exec(path)?.[1];
    if (method === 'POST' && doors.includes(door)) {
      opened.push({ door, by: person.name });
      return { status: 204 };
    }
    if (method === 'GET' && path === '/log') {
      if (person.role !== 'admin') return { status: 403, body: { error: 'for administrators' } };
      return { status: 200, body: { items: opened } };
    }
    return { status: 404, body: { error: 'not found' } };
  };

  return (request) => {
    const response = answer(request);
    // Only a request that was accepted starts the idle time again.
    if (response.status < 400) auth.touch(request.headers ?? {});
    return response;
  };
}
