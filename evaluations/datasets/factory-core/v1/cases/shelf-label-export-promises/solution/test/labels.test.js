import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportLabels, loadItem, runNightly } from '../src/index.js';

function shop(t) {
  const dir = mkdtempSync(join(tmpdir(), 'labels-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'items'));
  const items = { 'A-1': { name: 'Hex bolts M8', shelf: 'R2-04' }, 'A-2': { name: 'Washers' } };
  for (const [sku, item] of Object.entries(items)) writeFileSync(join(dir, 'items', `${sku}.json`), JSON.stringify(item));
  return dir;
}

test('loads an item', (t, done) => {
  loadItem(join(shop(t), 'items'), 'A-2', (err, item) => {
    assert.equal(err, null);
    assert.deepEqual(item, { name: 'Washers' });
    done();
  });
});

test('writes labels in order and names what is missing', (t, done) => {
  const dir = shop(t);
  const out = join(dir, 'labels.txt');
  exportLabels(join(dir, 'items'), ['A-2', 'A-9', 'A-1'], out, { skipMissing: true }, (err, result) => {
    assert.equal(err, null);
    assert.deepEqual(result, { file: out, labels: 2, missing: ['A-9'] });
    assert.equal(
      readFileSync(out, 'utf8'),
      'A-2                            -\nWashers\n--------------------------------\n' +
        'A-1                        R2-04\nHex bolts M8\n--------------------------------\n',
    );
    done();
  });
});

test('a missing item is an error and leaves no file', (t, done) => {
  const dir = shop(t);
  exportLabels(join(dir, 'items'), ['A-1', 'A-9'], join(dir, 'labels.txt'), (err) => {
    assert.equal(err.code, 'ITEM_NOT_FOUND');
    assert.equal(err.sku, 'A-9');
    assert.deepEqual(readdirSync(dir), ['items']);
    done();
  });
});

test('nightly goes on after a failed export', (t, done) => {
  const dir = shop(t);
  const job = (name, skus) => ({ name, items: 'items', skus, out: `${name}.txt` });
  writeFileSync(join(dir, 'nightly.json'), JSON.stringify({ exports: [job('hall-1', ['A-9']), job('hall-2', ['A-1'])] }));
  runNightly(join(dir, 'nightly.json'), (err, report) => {
    assert.equal(err, null);
    assert.deepEqual(report, { ok: ['hall-2'], failed: [{ name: 'hall-1', code: 'ITEM_NOT_FOUND' }] });
    done();
  });
});

test('promises give the same results', async (t) => {
  const dir = shop(t);
  const out = join(dir, 'labels.txt');
  assert.deepEqual(await exportLabels(join(dir, 'items'), ['A-1'], out), { file: out, labels: 1, missing: [] });
  await assert.rejects(loadItem(join(dir, 'items'), 'A-9'), { code: 'ITEM_NOT_FOUND', sku: 'A-9' });
  await assert.rejects(exportLabels(dir, 'A-1', out), TypeError);
  assert.throws(() => exportLabels(dir, 'A-1', out, () => {}), TypeError);
});

test('load may return a promise, and stops after the first error', async (t) => {
  const asked = [];
  const load = async (sku) => {
    asked.push(sku);
    if (sku === 'B') throw new Error('offline');
    await new Promise((r) => setTimeout(r, 5));
    return { name: sku };
  };
  const out = join(shop(t), 'labels.txt');
  await assert.rejects(exportLabels('', ['A', 'B', 'C', 'D'], out, { load, concurrency: 2 }), { message: 'offline' });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(asked, ['A', 'B']);
});
