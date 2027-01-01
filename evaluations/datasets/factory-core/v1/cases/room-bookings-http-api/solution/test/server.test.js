import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Calendar } from '../src/calendar.js';
import { createServer } from '../src/server.js';

const slot = (hour, room = 'attic') => ({ room, from: `2026-06-01T${hour}:00`, to: `2026-06-01T${hour}:45`, title: 'Talks' });

async function start(t) {
  const server = createServer({ calendar: new Calendar({ rooms: ['attic', 'garden'] }) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return async (method, path, body, headers) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      body: typeof body === 'object' ? JSON.stringify(body) : body,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : undefined };
  };
}

test('makes, reads and cancels a booking', async (t) => {
  const call = await start(t);
  const made = await call('POST', '/bookings', slot('09'));
  assert.equal(made.status, 201);
  assert.deepEqual((await call('GET', made.headers.get('location'))).body, made.body);
  assert.equal((await call('POST', '/bookings', slot('09'))).body.error.code, 'conflict');
  assert.equal((await call('DELETE', made.headers.get('location'))).status, 204);
  assert.equal((await call('DELETE', made.headers.get('location'))).status, 404);
});

test('refuses what the conventions refuse', async (t) => {
  const call = await start(t);
  for (const [status, code, field, ...args] of [
    [400, 'invalid_json', undefined, 'POST', '/bookings', '{'],
    [413, 'too_large', undefined, 'POST', '/bookings', { ...slot('09'), title: 'x'.repeat(17_000) }],
    [415, 'unsupported_media_type', undefined, 'POST', '/bookings', slot('09'), { 'content-type': 'text/plain' }],
    [422, 'validation_failed', undefined, 'POST', '/bookings', 'null'],
    [422, 'validation_failed', 'room', 'POST', '/bookings', slot('09', 'cellar')],
    [400, 'invalid_query', 'limit', 'GET', '/bookings?limit=0'],
    [400, 'invalid_query', 'cursor', 'GET', '/bookings?cursor=abc'],
    [400, 'invalid_query', 'rom', 'GET', '/bookings?rom=attic'],
    [404, 'not_found', undefined, 'GET', '/rooms'],
    [405, 'method_not_allowed', undefined, 'DELETE', '/bookings'],
  ]) {
    const r = await call(...args);
    assert.deepEqual([r.status, r.body.error.code, r.body.error.field], [status, code, field]);
  }
});

test('pages survive changes', async (t) => {
  const call = await start(t);
  const ids = [];
  for (const hour of ['09', '10', '11', '12']) ids.push((await call('POST', '/bookings', slot(hour))).body.id);
  const one = (await call('GET', '/bookings?limit=2')).body;
  await call('DELETE', `/bookings/${ids[1]}`);
  await call('POST', '/bookings', slot('08'));
  const two = (await call('GET', `/bookings?limit=2&cursor=${one.nextCursor}`)).body;
  assert.deepEqual(two.items.map((b) => b.id), ids.slice(2));
  assert.equal(two.nextCursor, null);
});

test('a retry makes nothing twice', async (t) => {
  const call = await start(t);
  const key = { 'idempotency-key': 'k1' };
  const first = await call('POST', '/bookings', slot('09'), key);
  await call('DELETE', first.headers.get('location'));
  const again = await call('POST', '/bookings', slot('09'), key);
  assert.deepEqual([again.status, again.body, again.headers.get('idempotent-replay')], [201, first.body, 'true']);
  assert.equal((await call('GET', '/bookings')).body.items.length, 0);
  assert.equal((await call('POST', '/bookings', slot('10'), key)).body.error.code, 'idempotency_key_reused');
});
