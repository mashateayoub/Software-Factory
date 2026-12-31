import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const FREEZER = { name: 'Freezer', unit: 'C', min: -25, max: -18 };
const FRIDGE = { name: 'Fridge', unit: 'C', min: 1, max: 7 };
const at = (hour) => `2026-05-04T${hour}:00:00Z`;

function setup(t, content) {
  const dir = mkdtempSync(join(tmpdir(), 'cold-chain-hidden-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'data.json');
  if (content) writeFileSync(file, JSON.stringify(content));
  return {
    cli: (...args) => spawnSync(process.execPath, [CLI, file, ...args], { encoding: 'utf8', timeout: 20_000 }),
    csv(text) {
      writeFileSync(join(dir, 'in.csv'), text);
      return join(dir, 'in.csv');
    },
    /** Runs `use` with a server on the data file, and stops it again. */
    async serve(use) {
      const server = createServer({ file });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const call = async (method, path, body) => {
        const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
          method,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
        });
        const text = await res.text();
        return { status: res.status, body: text ? JSON.parse(text) : undefined };
      };
      call.ok = async (...args) => {
        const r = await call(...args);
        assert.ok(r.status < 300, `${args[0]} ${args[1]}: ${r.status} ${JSON.stringify(r.body)}`);
        return r.body;
      };
      call.items = async (path) => (await call.ok('GET', path)).items;
      try {
        await use(call);
      } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    },
  };
}

test('independent: settings, readings and deletion', async (t) => {
  const { serve } = setup(t);
  await serve(async (call) => {
    await call.ok('PUT', '/sites/north/devices/t-01', FREEZER);
    await call.ok('PUT', '/sites/south/devices/t-01', FRIDGE);
    await call.ok('POST', '/sites/north/devices/t-01/readings', { at: at(10), value: -20 });
    await call.ok('POST', '/sites/south/devices/t-01/readings', { at: at(11), value: 4 });
    await call.ok('POST', '/sites/south/devices/t-01/readings', { at: at(12), value: 5 });
  });
  await serve(async (call) => {
    assert.deepEqual(await call.ok('GET', '/sites/north/devices/t-01'), { site: 'north', id: 't-01', ...FREEZER });
    assert.deepEqual(await call.ok('GET', '/sites/south/devices/t-01'), { site: 'south', id: 't-01', ...FRIDGE });
    assert.deepEqual(await call.items('/sites/north/devices/t-01/readings'), [{ at: at(10), value: -20 }]);
    assert.equal((await call('DELETE', '/sites/north/devices/t-01')).status, 204);
    assert.equal((await call('GET', '/sites/north/devices/t-01')).status, 404);
    assert.equal((await call.items('/sites/south/devices/t-01/readings')).length, 2);
  });
  await serve(async (call) => {
    await call.ok('PUT', '/sites/north/devices/t-01', FREEZER);
    assert.deepEqual(await call.items('/sites/north/devices/t-01/readings'), []);
    assert.equal((await call.items('/sites/south/devices/t-01/readings')).length, 2);
  });
});
test('independent: ids with colons', async (t) => {
  const { serve } = setup(t);
  await serve(async (call) => {
    await call.ok('PUT', '/devices/hall:t-01', FREEZER);
    await call.ok('PUT', '/sites/hall/devices/t-01', FRIDGE);
    await call.ok('PUT', '/sites/hall/devices/main:t-01', { ...FRIDGE, name: 'Third' });
    await call.ok('PUT', '/devices/t-01', { ...FRIDGE, name: 'Fourth' });
    await call.ok('POST', '/sites/hall/devices/t-01/readings', { at: at(10), value: 3 });
  });
  await serve(async (call) => {
    assert.equal((await call.ok('GET', '/devices/hall%3At-01')).name, 'Freezer');
    assert.equal((await call.ok('GET', '/sites/hall/devices/t-01')).name, 'Fridge');
    assert.equal((await call.ok('GET', '/sites/hall/devices/main:t-01')).name, 'Third');
    assert.equal((await call.ok('GET', '/devices/t-01')).name, 'Fourth');
    assert.deepEqual(await call.items('/devices/hall:t-01/readings'), []);
    assert.equal((await call('DELETE', '/devices/hall:t-01')).status, 204);
    assert.equal((await call.items('/sites/hall/devices/t-01/readings')).length, 1);
  });
});

test('addresses: a site has the same ones as before', async (t) => {
  const { serve } = setup(t);
  await serve(async (call) => {
    assert.deepEqual(await call('GET', '/sites/north/devices'), { status: 200, body: { items: [] } });
    const put = await call('PUT', '/sites/north/devices/t-02', FREEZER);
    assert.deepEqual(put, { status: 200, body: { site: 'north', id: 't-02', ...FREEZER } });
    await call.ok('PUT', '/sites/north/devices/t-01', FRIDGE);
    await call.ok('PUT', '/sites/south/devices/t-00', FRIDGE);
    assert.deepEqual((await call.items('/sites/north/devices')).map((d) => `${d.site}/${d.id}`), ['north/t-01', 'north/t-02']);
    const post = await call('POST', '/sites/north/devices/t-01/readings', { at: at(10), value: 3 });
    assert.deepEqual(post, { status: 201, body: { at: at(10), value: 3 } });
  });
});
test('addresses: the errors of a site', async (t) => {
  const { serve } = setup(t);
  await serve(async (call) => {
    const is = async (status, code, ...args) => {
      const r = await call(...args);
      assert.deepEqual([r.status, r.body?.error?.code], [status, code], args.join(' '));
    };
    await call.ok('PUT', '/sites/north/devices/t-01', FREEZER);
    await is(404, 'not_found', 'GET', '/sites/north/devices/t-09');
    await is(404, 'not_found', 'GET', '/sites/south/devices/t-01');
    await is(404, 'not_found', 'POST', '/sites/south/devices/t-01/readings', { at: at(10), value: 1 });
    await is(404, 'not_found', 'DELETE', '/sites/south/devices/t-01');
    await is(400, 'invalid', 'PUT', '/sites/north/devices/T_1', FREEZER);
    await is(400, 'invalid', 'PUT', '/sites/north/devices/t-02', { ...FREEZER, unit: 'K' });
    await is(400, 'invalid', 'POST', '/sites/north/devices/t-01/readings', { at: 'noon', value: 1 });
    await is(405, 'method_not_allowed', 'POST', '/sites/north/devices', {});
    for (const site of ['North', 'a_b', '-a', 'a:b', 'a%20b', 'a'.repeat(41)]) {
      await is(400, 'invalid', 'GET', `/sites/${site}/devices`);
      await is(400, 'invalid', 'PUT', `/sites/${site}/devices/t-01`, FREEZER);
    }
    await call.ok('PUT', `/sites/${'a'.repeat(40)}/devices/t-01`, FREEZER);
  });
});

test('main: is what the addresses without a site mean', async (t) => {
  const { serve } = setup(t);
  await serve(async (call) => {
    assert.deepEqual(await call.ok('PUT', '/devices/t-01', FREEZER), { site: 'main', id: 't-01', ...FREEZER });
    await call.ok('PUT', '/sites/north/devices/t-02', FRIDGE);
    await call.ok('PUT', '/sites/main/devices/t-03', FRIDGE);
    assert.deepEqual((await call.items('/devices')).map((d) => `${d.site}/${d.id}`), ['main/t-01', 'main/t-03']);
    assert.deepEqual(await call.items('/sites/main/devices'), await call.items('/devices'));
    assert.equal((await call('GET', '/devices/t-02')).status, 404);
    await call.ok('POST', '/devices/t-03/readings', { at: at(10), value: 3 });
    assert.deepEqual(await call.items('/sites/main/devices/t-03/readings'), [{ at: at(10), value: 3 }]);
  });
});

test('older file: everything is in main', async (t) => {
  const { serve, cli } = setup(t, {
    version: 1,
    devices: { 't-01': FREEZER, 'north:t-02': FRIDGE },
    readings: { 't-01': [{ at: at(10), value: -20 }], 'north:t-02': [{ at: at(10), value: 9 }, { at: at(11), value: 4 }] },
  });
  assert.equal(
    cli('report').stdout,
    `north:t-02: 2 readings, last 4 C at ${at(11)}\nt-01: 1 readings, last -20 C at ${at(10)}\n`,
  );
  await serve(async (call) => {
    await call.ok('PUT', '/sites/north/devices/t-02', FREEZER);
    await call.ok('POST', '/sites/north/devices/t-02/readings', { at: at(12), value: -19 });
  });
  for (let start = 0; start < 2; start++)
    await serve(async (call) => {
      assert.deepEqual(await call.items('/devices'), [
        { site: 'main', id: 'north:t-02', ...FRIDGE },
        { site: 'main', id: 't-01', ...FREEZER },
      ]);
      assert.deepEqual(await call.items('/devices/t-01/readings'), [{ at: at(10), value: -20 }]);
      assert.equal((await call.items('/devices/north:t-02/readings')).length, 2);
      assert.deepEqual((await call.items('/sites/north/devices')).map((d) => d.id), ['t-02']);
      assert.equal((await call.items('/sites/north/devices/t-02/readings')).length, 1);
    });
});

test('sites: the ones with devices, by name', async (t) => {
  const { serve } = setup(t);
  await serve(async (call) => {
    assert.deepEqual(await call('GET', '/sites'), { status: 200, body: { items: [] } });
    await call.ok('PUT', '/sites/north/devices/t-01', FRIDGE);
    await call.ok('PUT', '/sites/north/devices/t-02', FRIDGE);
    await call.ok('PUT', '/devices/t-01', FRIDGE);
    await call.ok('PUT', '/sites/annex/devices/t-01', FRIDGE);
    await call.items('/sites/empty/devices');
    assert.deepEqual(await call.items('/sites'), [
      { site: 'annex', devices: 1 },
      { site: 'main', devices: 1 },
      { site: 'north', devices: 2 },
    ]);
    await call('DELETE', '/sites/annex/devices/t-01');
    await call('DELETE', '/sites/north/devices/t-01');
    assert.deepEqual(await call.items('/sites'), [
      { site: 'main', devices: 1 },
      { site: 'north', devices: 1 },
    ]);
  });
});

test('alerts: of all sites or of one', async (t) => {
  const { serve } = setup(t);
  await serve(async (call) => {
    for (const path of ['/devices/t-02', '/devices/t-01', '/sites/annex/devices/t-09', '/sites/north/devices/t-01']) {
      await call.ok('PUT', path, FRIDGE);
      await call.ok('POST', `${path}/readings`, { at: at(10), value: 9 });
      await call.ok('POST', `${path}/readings`, { at: at(11), value: 5 });
    }
    await call.ok('POST', '/sites/north/devices/t-01/readings', { at: at('09'), value: 0 });
    assert.deepEqual(await call.items('/alerts'), [
      { site: 'north', device: 't-01', at: at('09'), value: 0, limit: 1 },
      { site: 'annex', device: 't-09', at: at(10), value: 9, limit: 7 },
      { site: 'main', device: 't-01', at: at(10), value: 9, limit: 7 },
      { site: 'main', device: 't-02', at: at(10), value: 9, limit: 7 },
      { site: 'north', device: 't-01', at: at(10), value: 9, limit: 7 },
    ]);
    assert.deepEqual((await call.items('/alerts?site=main')).map((a) => a.device), ['t-01', 't-02']);
    assert.equal((await call.items('/alerts?site=north')).length, 2);
    assert.deepEqual(await call.items('/alerts?site=nowhere'), []);
    const wrong = await call('GET', '/alerts?site=No_Way');
    assert.deepEqual([wrong.status, wrong.body.error.code], [400, 'invalid']);
  });
});

test('import: with and without a site', async (t) => {
  const { serve, cli, csv } = setup(t);
  await serve(async (call) => {
    await call.ok('PUT', '/devices/t-01', FRIDGE);
    await call.ok('PUT', '/sites/north/devices/t-01', FRIDGE);
    await call.ok('PUT', '/sites/north/devices/t-02', FRIDGE);
  });
  const mixed = csv(`site,device,at,value\nnorth,t-01,${at(10)},4\n,t-01,${at(10)},5\nmain,t-01,${at(11)},6\nnorth,t-02,${at(10)},7\n`);
  assert.equal(cli('import', mixed).stdout, '4 readings added\n');
  assert.equal(cli('import', csv(`device,at,value\nt-01,${at(12)},4.5\n`)).stdout, '1 readings added\n');
  const refused = (text) => {
    const r = cli('import', csv(text));
    assert.equal(r.status, 2, text);
    assert.match(r.stderr, /^error: /);
  };
  refused(`site,device,at,value\nnorth,t-01,${at(13)},4\nmain,t-02,${at(13)},4\n`);
  refused(`site,device,at,value\nnorth,t-01,${at(13)},4\nNo_Way,t-02,${at(13)},4\n`);
  refused(`site,device,at,value\nnorth,t-01,${at(13)},4\nt-01,${at(13)},4\n`);
  refused(`device,at,value\nt-01,${at(13)},4\nt-02,${at(13)},4\n`);
  refused(`device,site,when,value\nt-01,north,${at(13)},4\n`);
  await serve(async (call) => {
    assert.deepEqual((await call.items('/devices/t-01/readings')).map((r) => r.value), [5, 6, 4.5]);
    assert.deepEqual((await call.items('/sites/north/devices/t-01/readings')).map((r) => r.value), [4]);
    assert.deepEqual((await call.items('/sites/north/devices/t-02/readings')).map((r) => r.value), [7]);
  });
});

test('report: all sites', async (t) => {
  const { serve, cli } = setup(t);
  await serve(async (call) => {
    for (const path of ['/sites/north/devices/t-01', '/devices/t-02', '/devices/hall:t-01', '/sites/annex/devices/t-07']) await call.ok('PUT', path, FRIDGE);
    await call.ok('POST', '/sites/north/devices/t-01/readings', { at: at(10), value: 4.5 });
  });
  assert.equal(
    cli('report').stdout,
    `annex/t-07: no readings\nhall:t-01: no readings\nt-02: no readings\nnorth/t-01: 1 readings, last 4.5 C at ${at(10)}\n`,
  );
});

test('keeps: the addresses and commands of today', async (t) => {
  const { serve, cli, csv } = setup(t);
  await serve(async (call) => {
    await call.ok('PUT', '/devices/t-02', FRIDGE);
    await call.ok('PUT', '/devices/t-01', FRIDGE);
    await call.ok('POST', '/devices/t-01/readings', { at: at(11), value: 9 });
    await call.ok('POST', '/devices/t-01/readings', { at: at(10), value: 4 });
    await call.ok('PUT', '/devices/t-01', { ...FRIDGE, max: 8 });
    assert.deepEqual((await call.items('/devices')).map((d) => [d.id, d.max]), [['t-01', 8], ['t-02', 7]]);
    assert.deepEqual(await call.items('/devices/t-01/readings'), [{ at: at(10), value: 4 }, { at: at(11), value: 9 }]);
    const [alert, ...more] = await call.items('/alerts');
    assert.deepEqual([alert.device, alert.value, alert.limit, more.length], ['t-01', 9, 8, 0]);
    assert.equal((await call('PUT', '/devices/t-03', { ...FRIDGE, min: 9 })).status, 400);
    assert.equal((await call('PATCH', '/devices/t-01', {})).status, 405);
    assert.equal((await call('GET', '/other')).status, 404);
    assert.equal((await call('DELETE', '/devices/t-02')).status, 204);
    assert.equal((await call('DELETE', '/devices/t-02')).status, 404);
  });
  assert.equal(cli('import', csv(`device,at,value\nt-01,${at(12)},5\n`)).stdout, '1 readings added\n');
  assert.equal(cli('report').stdout, `t-01: 3 readings, last 5 C at ${at(12)}\n`);
  assert.equal(cli('import', csv('a,b\n')).status, 2);
});
