import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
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

test('sites do not see each other', async (t) => {
  const file = join(folder(t), 'data.json');
  let call = await start(t, file);
  await call('PUT', '/devices/north:t-01', FREEZER);
  await call('PUT', '/sites/north/devices/t-01', { ...FREEZER, max: -10 });
  await call('POST', '/sites/north/devices/t-01/readings', { at: '2026-05-04T11:00:00Z', value: -5 });
  call = await start(t, file);
  assert.deepEqual((await call('GET', '/devices')).body.items, [{ site: 'main', id: 'north:t-01', ...FREEZER }]);
  assert.deepEqual((await call('GET', '/devices/north:t-01/readings')).body.items, []);
  assert.deepEqual((await call('GET', '/sites')).body.items, [
    { site: 'main', devices: 1 },
    { site: 'north', devices: 1 },
  ]);
  assert.equal((await call('GET', '/alerts?site=main')).body.items.length, 0);
  assert.equal((await call('GET', '/alerts')).body.items[0].site, 'north');
  assert.equal((await call('GET', '/alerts?site=No_Way')).status, 400);
  assert.equal((await call('GET', '/sites/No_Way/devices')).status, 400);
  assert.equal((await call('DELETE', '/sites/north/devices/t-01')).status, 204);
  assert.equal((await call('GET', '/devices')).body.items.length, 1);
});

test('a file from before there were sites', async (t) => {
  const file = join(folder(t), 'data.json');
  const readings = [{ at: '2026-05-04T11:00:00Z', value: -20 }];
  writeFileSync(file, JSON.stringify({ version: 1, devices: { 'a:b': FREEZER }, readings: { 'a:b': readings } }));
  await (await start(t, file))('PUT', '/sites/a/devices/b', FREEZER);
  const call = await start(t, file);
  assert.deepEqual((await call('GET', '/sites/main/devices/a:b/readings')).body.items, readings);
  assert.deepEqual((await call('GET', '/sites/a/devices/b/readings')).body.items, []);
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
