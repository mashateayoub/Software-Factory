import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { exportLabels, loadItem, runNightly } from '../src/index.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const label = (sku, name, shelf = '-') => `${sku.padEnd(32 - shelf.length)}${shelf}\n${name}\n${'-'.repeat(32)}\n`;

function shop(t) {
  const dir = mkdtempSync(join(tmpdir(), 'labels-hidden-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const items = join(dir, 'items');
  mkdirSync(items);
  for (let i = 1; i <= 6; i++) writeFileSync(join(items, `S-${i}.json`), JSON.stringify({ name: `Part ${i}`, shelf: `R${i}` }));
  writeFileSync(join(items, 'BAD.json'), '{ "name": ');
  writeFileSync(join(items, 'NONAME.json'), '{ "shelf": "R1" }');
  return { dir, items, out: join(dir, 'out.txt') };
}

/** Both ways to call a function, as one that returns a promise. */
const forms = {
  promise: (fn) => (...args) => fn(...args),
  callback: (fn) => promisify(fn),
};

// ---------------------------------------------------------------- promise form
test('promise: loadItem', async (t) => {
  const { items } = shop(t);
  const p = loadItem(items, 'S-1');
  assert.equal(typeof p?.then, 'function');
  assert.deepEqual(await p, { name: 'Part 1', shelf: 'R1' });
  await assert.rejects(loadItem(items, 'S-9'), { name: 'ItemError', code: 'ITEM_NOT_FOUND', sku: 'S-9' });
  await assert.rejects(loadItem(items, 'BAD'), { code: 'ITEM_INVALID', sku: 'BAD' });
  await assert.rejects(loadItem(items, 'NONAME'), { code: 'ITEM_INVALID', sku: 'NONAME' });
});

test('promise: exportLabels with and without options', async (t) => {
  const { items, out } = shop(t);
  assert.deepEqual(await exportLabels(items, ['S-2', 'S-1'], out), { file: out, labels: 2, missing: [] });
  assert.equal(readFileSync(out, 'utf8'), label('S-2', 'Part 2', 'R2') + label('S-1', 'Part 1', 'R1'));
  const result = await exportLabels(items, ['X', 'S-3', 'Y'], out, { skipMissing: true });
  assert.deepEqual(result, { file: out, labels: 1, missing: ['X', 'Y'] });
  await assert.rejects(exportLabels(items, ['S-1', 'X'], out), { code: 'ITEM_NOT_FOUND', sku: 'X' });
  await assert.rejects(exportLabels(items, ['BAD'], out, { skipMissing: true }), { code: 'ITEM_INVALID' });
});

test('promise: runNightly', async (t) => {
  const { dir } = shop(t);
  const file = join(dir, 'nightly.json');
  const job = (name, skus, more) => ({ name, items: 'items', skus, out: `${name}.txt`, ...more });
  const exports = [job('a', ['S-1']), job('b', ['X']), job('c', ['X', 'S-2'], { skipMissing: true }), job('d', ['BAD'])];
  writeFileSync(file, JSON.stringify({ exports }));
  assert.deepEqual(await runNightly(file), {
    ok: ['a', 'c'],
    failed: [
      { name: 'b', code: 'ITEM_NOT_FOUND' },
      { name: 'd', code: 'ITEM_INVALID' },
    ],
  });
  await assert.rejects(runNightly(join(dir, 'none.json')), { code: 'ENOENT' });
  writeFileSync(file, 'x');
  await assert.rejects(runNightly(file), SyntaxError);
});

test('promise: wrong arguments reject and do not throw', async (t) => {
  const { items, out } = shop(t);
  for (const call of [
    () => loadItem(items, 7),
    () => loadItem(undefined, 'S-1'),
    () => exportLabels(items, 'S-1', out),
    () => exportLabels(items, ['S-1'], undefined, {}),
    () => runNightly(),
  ]) {
    let p;
    assert.doesNotThrow(() => (p = call()));
    await assert.rejects(p, TypeError);
  }
});

// ---------------------------------------------------------------- callback form
test('callback: results, errors and no return value', async (t) => {
  const { dir, items, out } = shop(t);
  const call = (fn, ...args) =>
    new Promise((resolve) => {
      let returned = false;
      const answers = [];
      const value = fn(...args, (...answer) => {
        assert.equal(returned, true, 'the callback came before the function returned');
        answers.push(answer);
        if (answers.length === 1) setTimeout(() => resolve(answers), 20);
      });
      returned = true;
      assert.equal(value, undefined);
    });
  assert.deepEqual(await call(loadItem, items, 'S-1'), [[null, { name: 'Part 1', shelf: 'R1' }]]);
  assert.deepEqual(await call(exportLabels, items, ['S-1'], out), [[null, { file: out, labels: 1, missing: [] }]]);
  assert.deepEqual(await call(exportLabels, items, [], out, {}), [[null, { file: out, labels: 0, missing: [] }]]);
  const load = (sku, cb) => (sku === 'bad' ? cb(new Error('no')) : cb(null, { name: sku }));
  const [failed, ...more] = await call(exportLabels, items, ['bad', 'ok', 'bad'], out, { load });
  assert.equal(failed[0].message, 'no');
  assert.equal(more.length, 0);
  writeFileSync(join(dir, 'n.json'), '{"exports":[]}');
  assert.deepEqual(await call(runNightly, join(dir, 'n.json')), [[null, { ok: [], failed: [] }]]);
  assert.equal((await call(loadItem, items, 'S-9'))[0][0].code, 'ITEM_NOT_FOUND');
  assert.equal((await call(runNightly, join(dir, 'none.json')))[0][0].code, 'ENOENT');
});

test('callback: wrong arguments throw at once', async (t) => {
  const { items, out } = shop(t);
  let called = 0;
  const cb = () => called++;
  assert.throws(() => loadItem(items, 7, cb), TypeError);
  assert.throws(() => exportLabels(items, 'S-1', out, cb), TypeError);
  assert.throws(() => exportLabels(items, ['S-1'], 5, {}, cb), TypeError);
  assert.throws(() => runNightly(5, cb), TypeError);
  await wait(20);
  assert.equal(called, 0);
});

test('callback: what it throws is an uncaught exception, not a second call', (t) => {
  const { dir, items, out } = shop(t);
  writeFileSync(join(dir, 'n.json'), '{"exports":[]}');
  const index = JSON.stringify(new URL('../src/index.js', import.meta.url).href);
  for (const call of [
    `loadItem(${JSON.stringify(items)}, 'S-1', cb)`,
    `loadItem(${JSON.stringify(items)}, 'S-9', cb)`,
    `exportLabels(${JSON.stringify(items)}, ['S-1'], ${JSON.stringify(out)}, cb)`,
    `exportLabels(${JSON.stringify(items)}, ['S-9'], ${JSON.stringify(out)}, cb)`,
    `runNightly(${JSON.stringify(join(dir, 'n.json'))}, cb)`,
  ]) {
    const code = `
      import { loadItem, exportLabels, runNightly } from ${index};
      let calls = 0; const seen = [];
      process.on('uncaughtException', (e) => seen.push(e.message));
      const cb = () => { calls++; throw new Error('from the callback'); };
      ${call};
      setTimeout(() => console.log(JSON.stringify({ calls, seen })), 500);`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(run.stdout), { calls: 1, seen: ['from the callback'] }, call);
  }
});

// ---------------------------------------------------------------- load
for (const [form, use] of Object.entries(forms)) {
  test(`load: may return a promise or call back (${form})`, async (t) => {
    const { out } = shop(t);
    const run = use(exportLabels);
    const loads = {
      promise: async (sku) => ({ name: `p ${sku}` }),
      late: (sku, cb) => void setTimeout(cb, 3, null, { name: `p ${sku}` }),
      sync: (sku, cb) => cb(null, { name: `p ${sku}` }),
      returnsNoPromise: (sku, cb) => setTimeout(cb, 3, null, { name: `p ${sku}` }),
      // A returned promise counts, even when the callback was used before it was returned.
      both: (sku, cb) => {
        cb(null, { name: 'old' });
        return Promise.resolve({ name: `p ${sku}` });
      },
      bothError: (sku, cb) => {
        cb(new Error('old'));
        return Promise.resolve({ name: `p ${sku}` });
      },
    };
    for (const [name, load] of Object.entries(loads)) {
      const result = await run('', ['a', 'b', 'c'], out, { load });
      assert.equal(result.labels, 3, name);
      assert.equal(readFileSync(out, 'utf8'), ['a', 'b', 'c'].map((s) => label(s, `p ${s}`)).join(''), name);
    }
  });

  test(`load: its errors (${form})`, async (t) => {
    const { out } = shop(t);
    const run = use(exportLabels);
    const missing = (sku) => Object.assign(new Error(`none ${sku}`), { code: 'ITEM_NOT_FOUND' });
    const loads = {
      promise: async (sku) => {
        if (sku === 'x') throw missing(sku);
        return { name: sku };
      },
      callback: (sku, cb) => setTimeout(() => (sku === 'x' ? cb(missing(sku)) : cb(null, { name: sku })), 2),
      throws: (sku, cb) => {
        if (sku === 'x') throw missing(sku);
        cb(null, { name: sku });
      },
    };
    for (const [name, load] of Object.entries(loads)) {
      await assert.rejects(run('', ['a', 'x', 'c'], out, { load }), { message: 'none x' }, name);
      assert.equal(existsSync(out), false);
      const result = await run('', ['a', 'x', 'c'], out, { load, skipMissing: true });
      assert.deepEqual(result, { file: out, labels: 2, missing: ['x'] }, name);
      rmSync(out);
    }
  });

  // ---------------------------------------------------------------- kept in both forms
  test(`kept: order, limit and progress (${form})`, async (t) => {
    const { out } = shop(t);
    const skus = Array.from({ length: 13 }, (_, i) => `N${i}`);
    for (const [concurrency, limit] of [[undefined, 4], [1, 1], [3, 3], [50, 13]]) {
      let active = 0;
      let most = 0;
      const progress = [];
      const load = (sku, cb) => {
        most = Math.max(most, ++active);
        setTimeout(() => {
          active--;
          if (sku === 'N5') cb(Object.assign(new Error('gone'), { code: 'ITEM_NOT_FOUND' }));
          else cb(null, { name: sku });
        }, 1 + ((Number(sku.slice(1)) * 7) % 11));
      };
      const options = { load, skipMissing: true, onProgress: (done, total) => progress.push([done, total]) };
      if (concurrency) options.concurrency = concurrency;
      const result = await use(exportLabels)('', skus, out, options);
      assert.equal(most, limit);
      assert.deepEqual(progress, skus.map((_, i) => [i + 1, 13]));
      assert.deepEqual(result.missing, ['N5']);
      assert.equal(readFileSync(out, 'utf8'), skus.filter((s) => s !== 'N5').map((s) => label(s, s)).join(''));
    }
  });

  test(`kept: nothing more is loaded after the first error (${form})`, async (t) => {
    const { out } = shop(t);
    const asked = [];
    const load = (sku, cb) => {
      asked.push(sku);
      setTimeout(() => (sku === '1' ? cb(new Error('offline')) : cb(null, { name: sku })), sku === '1' ? 2 : 15);
    };
    const skus = Array.from({ length: 12 }, (_, i) => String(i));
    await assert.rejects(use(exportLabels)('', skus, out, { load, concurrency: 3 }), { message: 'offline' });
    await wait(60);
    assert.deepEqual(asked, ['0', '1', '2']);
    assert.equal(existsSync(out), false);
  });

  test(`kept: nothing more is loaded after an error given at once (${form})`, async (t) => {
    const { out } = shop(t);
    const fails = {
      callback: (cb) => cb(new Error('offline')),
      throws: () => {
        throw new Error('offline');
      },
    };
    for (const [name, fail] of Object.entries(fails)) {
      const asked = [];
      const load = (sku, cb) => {
        asked.push(sku);
        fail(cb);
      };
      const run = use(exportLabels)('', ['0', '1', '2', '3'], out, { load, concurrency: 3 });
      await assert.rejects(run, { message: 'offline' }, name);
      assert.deepEqual(asked, ['0'], name);
      assert.equal(existsSync(out), false);
    }
  });

  test(`kept: no temporary file stays behind (${form})`, async (t) => {
    const { dir, items, out } = shop(t);
    mkdirSync(join(out, 'inside'), { recursive: true });
    await assert.rejects(use(exportLabels)(items, ['S-1'], out));
    assert.deepEqual(readdirSync(dir).sort(), ['items', 'out.txt']);
    await assert.rejects(use(exportLabels)(items, ['S-1'], join(dir, 'none', 'x.txt')), { code: 'ENOENT' });
  });
}

// ---------------------------------------------------------------- the command
test('command: output and exit codes', (t) => {
  const { items, out } = shop(t);
  const run = (...args) => {
    const r = spawnSync(process.execPath, [resolve('bin/labels.js'), ...args], { encoding: 'utf8' });
    return [r.status, r.stdout, r.stderr];
  };
  assert.deepEqual(run(items, out, 'S-1', 'X', 'S-2', '--skip-missing'), [0, '2 labels written\n', 'left out: X\n']);
  assert.deepEqual(run(items, out, 'S-1', 'X'), [1, '', 'labels: no item X\n']);
  assert.deepEqual(run(items, out), [
    2,
    '',
    'usage: labels <items folder> <output file> <stock number...> [--skip-missing]\n',
  ]);
});
