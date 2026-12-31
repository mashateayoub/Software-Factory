import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Calendar } from '../src/calendar.js';

const ROOMS = ['attic', 'garden', 'loft'];
const at = (hour, minute = 0) => `2026-06-01T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
const slot = (from, to, room = 'attic', title = 'Talks') => ({ room, from: at(from), to: at(to), title });

/** Runs `use` with a client of a fresh server. */
async function withApi(use) {
  const { createServer } = await import('../src/server.js');
  const server = createServer({ calendar: new Calendar({ rooms: ROOMS }) });
  assert.equal(server.listening, false);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const raw = async (method, path, { body, headers } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      body,
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    if (text) assert.match(res.headers.get('content-type'), /^application\/json; ?charset=utf-8$/i);
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : undefined };
  };
  const api = {
    raw,
    get: (path) => raw('GET', path),
    remove: (path) => raw('DELETE', path),
    post: (body, headers = {}) =>
      raw('POST', '/bookings', { body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } }),
    async made(body, headers) {
      const r = await api.post(body, headers);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body;
    },
    async items(path = '/bookings') {
      const r = await api.get(path);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return r.body.items;
    },
  };
  try {
    await use(api);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

function assertError(r, status, code, field) {
  assert.deepEqual([r.status, r.body?.error?.code], [status, code]);
  assert.ok(typeof r.body.error.message === 'string' && r.body.error.message);
  assert.equal(r.body.error.field, field);
}

test('bookings: made, read, listed and cancelled', async () => {
  await withApi(async (api) => {
    const r = await api.post({ ...slot(10, 11), title: ' Talks ' });
    assert.equal(r.status, 201);
    assert.deepEqual(r.body, { id: r.body.id, ...slot(10, 11) });
    assert.equal(r.headers.get('location'), `/bookings/${r.body.id}`);
    assert.equal(r.headers.get('idempotent-replay'), null);
    const one = await api.get(r.headers.get('location'));
    assert.deepEqual([one.status, one.body], [200, r.body]);

    const early = await api.made(slot(8, 9, 'garden'));
    const same = await api.made(slot(10, 11, 'garden'));
    assert.deepEqual((await api.get('/bookings')).body, { items: [early, r.body, same], nextCursor: null });
    assert.deepEqual(await api.items('/bookings?room=garden'), [early, same]);
    assert.deepEqual(await api.items('/bookings?room=loft'), []);
    assert.deepEqual(await api.items('/bookings?room=cellar'), []);

    const gone = await api.remove(`/bookings/${early.id}`);
    assert.deepEqual([gone.status, gone.body], [204, undefined]);
    assert.equal((await api.get(`/bookings/${early.id}`)).status, 404);
    await api.made(slot(8, 9, 'garden'));
  });
});

test('errors: fields and conflicts', async () => {
  await withApi(async (api) => {
    await api.made(slot(10, 12));
    assertError(await api.post(slot(11, 13)), 409, 'conflict');
    assertError(await api.post(slot(10, 12, 'cellar')), 422, 'validation_failed', 'room');
    assertError(await api.post({ ...slot(1, 2), from: 'one' }), 422, 'validation_failed', 'from');
    assertError(await api.post(slot(2, 2)), 422, 'validation_failed', 'to');
    assertError(await api.post({ ...slot(1, 2), title: undefined }), 422, 'validation_failed', 'title');
  });
});
test('errors: addresses, methods and query parameters', async () => {
  await withApi(async (api) => {
    const { id } = await api.made(slot(10, 12));
    assertError(await api.get('/bookings/bk-999999'), 404, 'not_found');
    assertError(await api.remove('/bookings/bk-999999'), 404, 'not_found');
    assertError(await api.get('/rooms'), 404, 'not_found');
    assertError(await api.get('/'), 404, 'not_found');
    const allow = (r) => (r.headers.get('allow') ?? '').split(/\s*,\s*/).filter((m) => !['HEAD', 'OPTIONS'].includes(m)).sort();
    const list = await api.remove('/bookings');
    assertError(list, 405, 'method_not_allowed');
    assert.deepEqual(allow(list), ['GET', 'POST']);
    const one = await api.raw('PUT', `/bookings/${id}`, { body: '{}', headers: { 'content-type': 'application/json' } });
    assertError(one, 405, 'method_not_allowed');
    assert.deepEqual(allow(one), ['DELETE', 'GET']);
    for (const [query, field] of [
      ['limit=0', 'limit'],
      ['limit=101', 'limit'],
      ['limit=2.5', 'limit'],
      ['limit=ten', 'limit'],
      ['limit=', 'limit'],
      ['cursor=!!!', 'cursor'],
      ['cursor=nonsense', 'cursor'],
      ['cursor=ImFiIg', 'cursor'], // readable, but not a place in the list
      ['rooms=attic', 'rooms'],
      ['room=attic&page=2', 'page'],
    ])
      assertError(await api.get(`/bookings?${query}`), 400, 'invalid_query', field);
  });
});

test('bodies: what cannot be read is refused', async () => {
  await withApi(async (api) => {
    const send = (body, type) => api.raw('POST', '/bookings', { body, headers: type ? { 'content-type': type } : {} });
    const good = JSON.stringify(slot(10, 11));
    assertError(await send(good, 'text/plain'), 415, 'unsupported_media_type');
    assertError(await send(good, 'application/x-www-form-urlencoded'), 415, 'unsupported_media_type');
    assertError(await send(new Uint8Array(Buffer.from(good))), 415, 'unsupported_media_type');
    assertError(await send('{"room": ', 'application/json'), 400, 'invalid_json');
    assertError(await send('', 'application/json'), 400, 'invalid_json');
    for (const other of ['null', '[]', '"attic"', '7']) assertError(await send(other, 'application/json'), 422, 'validation_failed');
    // More than 16 KiB of bytes, but fewer characters.
    const long = JSON.stringify({ ...slot(10, 11), title: 'é'.repeat(9_000) });
    assertError(await send(long, 'application/json'), 413, 'too_large');
    assertError(await send(JSON.stringify({ ...slot(10, 11), title: 'x'.repeat(20_000) }), 'application/json'), 413, 'too_large');
    assert.deepEqual(await api.items(), []);
    const fits = JSON.stringify({ ...slot(10, 11), title: 'x'.repeat(16_000) });
    assert.equal((await send(fits, 'Application/JSON; charset=UTF-8')).status, 201);
  });
});

test('pages: limit, cursor and the end', async () => {
  await withApi(async (api) => {
    const all = [];
    for (let i = 0; i < 24; i++) all.push(await api.made({ room: 'attic', from: at(i), to: at(i, 30), title: `n${i}` }));
    await api.made(slot(3, 4, 'garden'));
    const walk = async (query) => {
      const pages = [];
      for (let cursor; cursor !== null; ) {
        const { status, body } = await api.get(`/bookings?${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        assert.equal(status, 200, JSON.stringify(body));
        pages.push(body.items.map((b) => b.id));
        cursor = body.nextCursor;
        assert.ok(cursor === null || typeof cursor === 'string');
        assert.ok(pages.length < 30, 'the pages do not end');
      }
      return pages;
    };
    const ids = all.map((b) => b.id);
    assert.deepEqual(await walk('room=attic'), [ids.slice(0, 20), ids.slice(20)]);
    assert.deepEqual(await walk('room=attic&limit=8'), [ids.slice(0, 8), ids.slice(8, 16), ids.slice(16)]);
    assert.deepEqual(await walk('room=attic&limit=24'), [ids]);
    assert.deepEqual((await walk('limit=1')).length, 25);
    assert.deepEqual((await walk('limit=100')).map((p) => p.length), [25]);
  });
});

test('walk: bookings made and cancelled between two pages', async () => {
  await withApi(async (api) => {
    const made = [];
    for (const hour of [6, 8, 10, 12, 14, 16]) made.push(await api.made(slot(hour, hour + 1)));
    // Same start in other rooms: the order is by id.
    const twin = await api.made(slot(8, 9, 'garden'));
    const next = async (cursor) => (await api.get(`/bookings?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)).body;
    const one = await next();
    assert.deepEqual(one.items.map((b) => b.id), [made[0].id, made[1].id]);
    await api.made(slot(5, 6)); // before the cursor
    await api.remove(`/bookings/${made[1].id}`); // the last one of the page before
    const late = await api.made(slot(8, 9, 'loft'));
    const two = await next(one.nextCursor);
    assert.deepEqual(two.items.map((b) => b.id), [twin.id, late.id]);
    await api.remove(`/bookings/${made[0].id}`);
    const three = await next(two.nextCursor);
    assert.deepEqual(three.items.map((b) => b.id), [made[2].id, made[3].id]);
    // All that would follow is cancelled.
    await api.remove(`/bookings/${made[4].id}`);
    await api.remove(`/bookings/${made[5].id}`);
    assert.deepEqual(await next(three.nextCursor), { items: [], nextCursor: null });
  });
});

const KEY = { 'idempotency-key': 'door-7-0001' };
test('retries: the same request gets the same answer', async () => {
  await withApi(async (api) => {
    const first = await api.post(slot(10, 11), KEY);
    assert.equal(first.status, 201);
    assert.equal(first.headers.get('idempotent-replay'), null);
    const again = async (body) => {
      const r = await api.post(body, KEY);
      assert.deepEqual([r.status, r.body], [201, first.body]);
      assert.equal(r.headers.get('location'), first.headers.get('location'));
      assert.equal(r.headers.get('idempotent-replay'), 'true');
    };
    await again(slot(10, 11));
    const { room, from, to, title } = slot(10, 11);
    await again({ title, to, from, room });
    assert.equal((await api.items()).length, 1);
    await api.remove(`/bookings/${first.body.id}`);
    await again(slot(10, 11));
    assert.deepEqual(await api.items(), []);
    assertError(await api.post(slot(12, 13), KEY), 422, 'idempotency_key_reused');
    await api.made(slot(12, 13), { 'idempotency-key': 'door-7-0002' });
  });
});
test('retries: without a key, or after a failure', async () => {
  await withApi(async (api) => {
    const { id } = await api.made(slot(10, 11));
    assertError(await api.post(slot(10, 11)), 409, 'conflict');
    assertError(await api.post(slot(10, 11), KEY), 409, 'conflict');
    await api.remove(`/bookings/${id}`);
    const r = await api.post(slot(10, 11), KEY);
    assert.deepEqual([r.status, r.headers.get('idempotent-replay')], [201, null]);
    const other = { 'idempotency-key': 'door-7-0003' };
    assertError(await api.post(slot(14, 14), other), 422, 'validation_failed', 'to');
    await api.made(slot(14, 15), other);
  });
});
