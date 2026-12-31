import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Samples } from '../src/samples.js';

const TAP = { point: 'Tap 3, school', takenAt: '2026-04-02T08:15' };
const WELL = { point: 'Old well', takenAt: '2026-04-02T09:00', note: 'cloudy' };
const JSON_TYPE = 'application/json';
const MERGE_TYPE = 'application/merge-patch+json';

/** Runs `use` with a client of a fresh server. */
async function withApi(use) {
  const { createServer } = await import('../src/server.js');
  const samples = new Samples();
  const server = createServer({ samples });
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
    return { status: res.status, headers: res.headers, tag: res.headers.get('etag'), body: text ? JSON.parse(text) : undefined };
  };
  const send = (method, path, value, type, headers = {}) =>
    raw(method, path, { body: typeof value === 'string' ? value : JSON.stringify(value), headers: { 'content-type': type, ...headers } });
  const api = {
    samples,
    raw,
    send,
    get: (path, headers) => raw('GET', path, { headers }),
    post: (value) => send('POST', '/samples', value, JSON_TYPE),
    patch: (id, value, tag) => send('PATCH', `/samples/${id}`, value, MERGE_TYPE, tag === undefined ? {} : { 'if-match': tag }),
    move: (id, status, tag) => send('PUT', `/samples/${id}/status`, { status }, JSON_TYPE, tag === undefined ? {} : { 'if-match': tag }),
    async made(value = TAP) {
      const r = await api.post(value);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return { id: r.body.id, tag: r.tag };
    },
  };
  try {
    await use(api);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

function assertError(r, status, code, fields) {
  assert.deepEqual([r.status, r.body?.error?.code], [status, code]);
  assert.ok(typeof r.body.error.message === 'string' && r.body.error.message);
  assert.deepEqual(r.body.error.fields, fields);
}
const isTag = (tag) => assert.match(tag ?? '', /^"[^"]*"$/);

test('resources: made, read, listed and moved on', async () => {
  await withApi(async (api) => {
    const made = await api.post(TAP);
    assert.equal(made.status, 201);
    assert.equal(made.headers.get('location'), '/samples/S-1');
    assert.deepEqual(made.body, { id: 'S-1', ...TAP, note: null, status: 'received' });
    isTag(made.tag);
    await api.made(WELL);

    const one = await api.get('/samples/S-1');
    assert.deepEqual([one.status, one.body, one.tag], [200, made.body, made.tag]);

    const moved = await api.move('S-2', 'analysing', (await api.get('/samples/S-2')).tag);
    assert.deepEqual([moved.status, moved.body.status, moved.body.note], [200, 'analysing', 'cloudy']);
    isTag(moved.tag);

    const all = await api.get('/samples');
    assert.equal(all.status, 200);
    assert.deepEqual(all.body, { items: [made.body, moved.body] });
    assert.deepEqual((await api.get('/samples?status=analysing')).body, { items: [moved.body] });
    assert.deepEqual((await api.get('/samples?status=done')).body, { items: [] });
  });
});

test('errors: address, method and values', async () => {
  await withApi(async (api) => {
    const { id, tag } = await api.made();
    assertError(await api.get('/samples/S-9'), 404, 'not_found');
    assertError(await api.get('/sample'), 404, 'not_found');
    assertError(await api.patch('S-9', { note: 'x' }, tag), 404, 'not_found');
    assertError(await api.move('S-9', 'done', tag), 404, 'not_found');
    for (const [method, path, allow] of [
      ['DELETE', `/samples/${id}`, ['GET', 'PATCH']],
      ['PUT', '/samples', ['GET', 'POST']],
      ['GET', `/samples/${id}/status`, ['PUT']],
    ]) {
      const r = await api.raw(method, path);
      assertError(r, 405, 'method_not_allowed');
      const listed = r.headers.get('allow').split(',').map((m) => m.trim()).filter((m) => m !== 'HEAD' && m !== 'OPTIONS');
      assert.deepEqual(listed.sort(), allow);
    }
    assertError(await api.get('/samples?status=lost'), 400, 'invalid', ['status']);
    assertError(await api.post({ takenAt: 'today', colour: 'red' }), 400, 'invalid', ['colour', 'point', 'takenAt']);
    assertError(await api.move(id, 'lost', tag), 400, 'invalid', ['status']);
    const both = await api.send('PUT', `/samples/${id}/status`, { status: 'lost', unexpected: true }, JSON_TYPE, { 'if-match': tag });
    assertError(both, 400, 'invalid', ['status', 'unexpected']);
    assertError(await api.move(id, 'done', tag), 409, 'wrong_state');
    assert.equal(api.samples.list().length, 1);
    assert.equal(api.samples.get(id).status, 'received');
  });
});

test('conditional: a change needs the current tag', async () => {
  await withApi(async (api) => {
    const { id, tag } = await api.made();
    assertError(await api.patch(id, { note: 'a' }), 428, 'precondition_required');
    assertError(await api.move(id, 'analysing'), 428, 'precondition_required');
    for (const wrong of ['"nope"', '*', tag.slice(1, -1)]) {
      assertError(await api.patch(id, { note: 'a' }, wrong), 412, 'precondition_failed');
      assertError(await api.move(id, 'analysing', wrong), 412, 'precondition_failed');
    }
    assert.deepEqual(api.samples.get(id), { id, ...TAP, note: null, status: 'received' });

    const first = await api.patch(id, { note: 'a' }, tag);
    assert.equal(first.status, 200);
    assert.notEqual(first.tag, tag);
    assertError(await api.patch(id, { note: 'b' }, tag), 412, 'precondition_failed');
    const moved = await api.move(id, 'analysing', first.tag);
    assert.equal(moved.status, 200);
    assert.notEqual(moved.tag, first.tag);
    assertError(await api.patch(id, { note: 'b' }, first.tag), 412, 'precondition_failed');
    assert.equal(api.samples.get(id).note, 'a');
  });
});
test('conditional: of two changes made at once only one wins', async () => {
  await withApi(async (api) => {
    const { id, tag } = await api.made();
    const results = await Promise.all(['a', 'b', 'c', 'd'].map((note) => api.patch(id, { note }, tag)));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 412, 412, 412]);
    assert.equal(api.samples.get(id).note, results.find((r) => r.status === 200).body.note);
  });
});
test('conditional: an unchanged sample is not sent again', async () => {
  await withApi(async (api) => {
    const { id, tag } = await api.made();
    const same = await api.get(`/samples/${id}`, { 'if-none-match': tag });
    assert.deepEqual([same.status, same.tag, same.body], [304, tag, undefined]);
    await api.patch(id, { note: 'a' }, tag);
    const changed = await api.get(`/samples/${id}`, { 'if-none-match': tag });
    assert.deepEqual([changed.status, changed.body.note], [200, 'a']);
  });
});

test('patch: only what is named changes', async () => {
  await withApi(async (api) => {
    let { id, tag } = await api.made(WELL);
    const patch = async (value) => {
      const r = await api.patch(id, value, tag);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      tag = r.tag;
      return r.body;
    };
    assert.deepEqual(await patch({ point: ' Spring ' }), { id, ...WELL, point: 'Spring', status: 'received' });
    assert.equal((await patch({ note: null })).note, null);
    assert.deepEqual(await patch({ note: 'clear' }), { id, ...WELL, point: 'Spring', note: 'clear', status: 'received' });
  });
});
test('patch: other members change nothing', async () => {
  await withApi(async (api) => {
    const { id, tag } = await api.made(WELL);
    const before = api.samples.get(id);
    for (const [value, fields] of [
      [{ note: 'x', status: 'done' }, ['status']],
      [{ takenAt: '2026-04-01T00:00' }, ['takenAt']],
      [{ id: 'S-7', point: null }, ['id', 'point']],
    ]) {
      assertError(await api.patch(id, value, tag), 400, 'invalid', fields);
      assert.deepEqual(api.samples.get(id), before);
    }
  });
});

test('bodies: another media type, too large, not an object', async () => {
  await withApi(async (api) => {
    const { id, tag } = await api.made();
    const match = { 'if-match': tag };
    const large = JSON.stringify({ point: 'p', takenAt: TAP.takenAt, note: 'n'.repeat(10_000) });
    assertError(await api.send('POST', '/samples', TAP, 'text/plain'), 415, 'unsupported_media_type');
    assertError(await api.send('POST', '/samples', TAP, MERGE_TYPE), 415, 'unsupported_media_type');
    assertError(await api.send('PATCH', `/samples/${id}`, { note: 'x' }, JSON_TYPE, match), 415, 'unsupported_media_type');
    assertError(await api.send('POST', '/samples', large, JSON_TYPE), 413, 'too_large');
    assertError(await api.send('PATCH', `/samples/${id}`, large, MERGE_TYPE, match), 413, 'too_large');
    for (const body of ['{', '', '[1]', 'null', '"text"', '7']) {
      assertError(await api.send('POST', '/samples', body, JSON_TYPE), 400, 'invalid');
      assertError(await api.send('PATCH', `/samples/${id}`, body, MERGE_TYPE, match), 400, 'invalid');
      assertError(await api.send('PUT', `/samples/${id}/status`, body, JSON_TYPE, match), 400, 'invalid');
    }
    assert.deepEqual(api.samples.list(), [{ id, ...TAP, note: null, status: 'received' }]);
    const ok = await api.send('POST', '/samples', WELL, 'application/json; charset=utf-8');
    assert.equal(ok.status, 201);
  });
});
