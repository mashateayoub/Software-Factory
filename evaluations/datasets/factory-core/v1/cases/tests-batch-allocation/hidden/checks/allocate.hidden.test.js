// Runs test/allocate.test.js in a copy of the project, on several versions of src/allocate.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const present = readFileSync('checks/allocate-present.js', 'utf8');
const rewrite = readFileSync('checks/allocate-rewrite.js', 'utf8');

function runTests(source) {
  assert.ok(existsSync('test/allocate.test.js'), 'test/allocate.test.js is missing');
  const dir = mkdtempSync(join(tmpdir(), 'allocate-'));
  try {
    for (const part of ['package.json', 'README.md', 'src', 'test']) cpSync(part, join(dir, part), { recursive: true });
    writeFileSync(join(dir, 'src/allocate.js'), source);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // this run is not a part of the outer one
    delete env.NODE_OPTIONS;
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'test/allocate.test.js'], {
      cwd: dir,
      env,
      encoding: 'utf8',
      timeout: 30_000,
    });
    const passed = Number(/^# pass (\d+)$/m.exec(r.stdout)?.[1] ?? 0);
    return { ok: r.status === 0 && passed > 0, output: r.stdout.replace(/^/gm, '  ').slice(0, 4_000) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const passes = (source) => {
  const r = runTests(source);
  assert.ok(r.ok, `the tests fail on code that follows the README:\n${r.output}`);
};

test('present code passes', () => passes(present));
test('rewrite that follows the README passes', () => passes(rewrite));

const sorted = '.sort(byUse)';
const BROKEN = {
  choice: {
    '1: another product is used': ['b.product === product && ', ''],
    '2: a blocked batch is used': [' && !b.blocked', ''],
    '3: a batch is used on the day it expires': ['b.expires > shipOn', 'b.expires >= shipOn'],
    '3: a batch is not used on its last good day': [
      'b.expires > shipOn',
      'Date.parse(b.expires) - Date.parse(shipOn) > 86_400_000',
    ],
    '4: the last to expire is used first': ['expiresA < expiresB ? -1 : 1', 'expiresA > expiresB ? -1 : 1'],
    '4: goods that do not expire come first': ["'9999-12-31'", "''"],
    '4: batches are used in the given order': [sorted, ''],
    '5: the largest quantity is used first': ['a.quantity - b.quantity', 'b.quantity - a.quantity'],
    '5: the quantity does not matter': ['a.quantity - b.quantity', '0'],
    '5: equal batches are used in reverse order': [sorted, `.reverse()${sorted}`],
    '6: one batch that is large enough goes first': [
      sorted,
      `${sorted}.sort((a, b) => (b.quantity >= quantity) - (a.quantity >= quantity))`,
    ],
    '6: the picks are not in the order of use': [
      '{ ok: true, picks,',
      '{ ok: true, picks: batches.flatMap((b) => picks.filter((p) => p.id === b.id)),',
    ],
    '6: there is a pick of 0': [' && b.quantity > 0', ''],
  },
  result: {
    '7: picks of an incomplete order': ['{ ok: false, picks: [], missing }', '{ ok: false, picks, missing }'],
    '7: an incomplete order is ok': ['{ ok: false, picks: [], missing }', '{ ok: true, picks, missing }'],
    '7: missing is the ordered quantity': ['picks: [], missing }', 'picks: [], missing: quantity }'],
    '8: 0 is accepted': ['quantity <= 0', 'quantity < 0'],
    '8: a negative quantity is accepted': ['quantity <= 0', 'quantity === 0'],
    '8: a fraction is accepted': ['!Number.isInteger(quantity) || ', ''],
    '8: another kind of error': ['new RangeError', 'new TypeError'],
    '9: the list is sorted in place': ['const picks = [];', 'const picks = [];\n  batches.sort(byUse);'],
    '9: the batches are booked': ['missing -= used;', 'missing -= used;\n    batch.quantity -= used;'],
  },
};

for (const [group, versions] of Object.entries(BROKEN))
  for (const [name, [from, to]] of Object.entries(versions))
    test(`broken ${group}, rule ${name}`, () => {
      const source = present.replace(from, to);
      assert.notEqual(source, present, 'this version is not broken');
      // Tests that fail on the right code notice nothing.
      passes(present);
      assert.ok(!runTests(source).ok, `the tests pass although rule ${name}`);
    });
