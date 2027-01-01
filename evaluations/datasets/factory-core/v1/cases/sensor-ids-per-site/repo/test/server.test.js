import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { FREEZER, folder, start } from './helpers.js';

test('devices and readings', async (t) => {
  const call = await start(t, join(folder(t), 'data.json'));
  assert.equal((await call('PUT', '/devices/t-01', FREEZER)).status, 200);
  assert.equal((await call('POST', '/devices/t-01/readings', { at: '2026-05-04T11:00:00Z', value: -17 })).status, 201);
  assert.equal((await call('POST', '/devices/t-01/readings', { at: '2026-05-04T10:00:00Z', value: -20 })).status, 201);
  assert.deepEqual(
    (await call('GET', '/devices/t-01/readings')).body.items.map((r) => r.value),
    [-20, -17],
  );
  const [alert] = (await call('GET', '/alerts')).body.items;
  assert.equal(alert.device, 't-01');
  assert.equal(alert.limit, -18);
});

test('errors', async (t) => {
  const call = await start(t, join(folder(t), 'data.json'));
  assert.equal((await call('GET', '/devices/t-09')).status, 404);
  assert.equal((await call('PUT', '/devices/T_1', FREEZER)).body.error.code, 'invalid');
  assert.equal((await call('POST', '/alerts', {})).status, 405);
});

test('a new server reads what the last one stored', async (t) => {
  const file = join(folder(t), 'data.json');
  await (await start(t, file))('PUT', '/devices/t-01', FREEZER);
  assert.equal((await (await start(t, file))('GET', '/devices')).body.items.length, 1);
});
