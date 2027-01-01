import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HEADER = 'customer,not due,1-30,31-60,over 60,credit,total';
const cli = (...args) => spawnSync(process.execPath, ['src/main.js', ...args], { encoding: 'utf8' });

/** The lines of the report for these entries. */
function report(entries, asOf) {
  const folder = mkdtempSync(join(tmpdir(), 'ageing-'));
  try {
    const file = join(folder, 'ledger.json');
    writeFileSync(file, JSON.stringify({ entries }));
    const { status, stdout, stderr } = cli('ageing', file, '--as-of', asOf);
    assert.equal(status, 0, stderr);
    return stdout.trimEnd().split('\n');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
const inv = (number, date, due, cents, customer = 'Ahorn') => ({ type: 'invoice', number, customer, date, due, cents });
const pay = (number, date, cents, invoice, customer = 'Ahorn') => ({ type: 'payment', number, customer, date, cents, invoice });
const cred = (...args) => ({ ...pay(...args), type: 'credit' });

test('columns: the sample file at the end of March', () => {
  const { stdout } = cli('ageing', 'data/2026.json', '--as-of', '2026-03-31');
  assert.deepEqual(stdout.trimEnd().split('\n'), [
    HEADER,
    'Bakery Nord,0.00,1235.50,0.00,0.00,0.00,1235.50',
    'Cafe Klee,0.00,0.00,0.00,0.00,0.50,-0.50',
    'Hotel Lindenhof,0.00,0.00,1600.00,0.00,0.00,1600.00',
    'TOTAL,0.00,1235.50,1600.00,0.00,0.50,2835.00',
  ]);
});

test('columns: the first and the last day of each', () => {
  const entries = [inv('R-1', '2025-12-01', '2025-12-31', 100000)];
  const at = (day) => report(entries, day)[1];
  assert.equal(at('2025-12-31'), 'Ahorn,1000.00,0.00,0.00,0.00,0.00,1000.00');
  assert.equal(at('2026-01-01'), 'Ahorn,0.00,1000.00,0.00,0.00,0.00,1000.00');
  assert.equal(at('2026-01-30'), 'Ahorn,0.00,1000.00,0.00,0.00,0.00,1000.00');
  assert.equal(at('2026-01-31'), 'Ahorn,0.00,0.00,1000.00,0.00,0.00,1000.00');
  assert.equal(at('2026-03-01'), 'Ahorn,0.00,0.00,1000.00,0.00,0.00,1000.00');
  assert.equal(at('2026-03-02'), 'Ahorn,0.00,0.00,0.00,1000.00,0.00,1000.00');
});

test('day: entries dated later are not known yet', () => {
  const entries = [
    pay('P-1', '2026-02-10', 4000, 'R-1'),
    inv('R-1', '2026-01-05', '2026-02-04', 10000),
    cred('C-1', '2026-02-11', 1000, 'R-1'),
    inv('R-2', '2026-02-11', '2026-03-11', 7000),
  ];
  assert.deepEqual(report(entries, '2026-01-04'), [HEADER, 'TOTAL,0.00,0.00,0.00,0.00,0.00,0.00']);
  assert.equal(report(entries, '2026-01-05')[1], 'Ahorn,100.00,0.00,0.00,0.00,0.00,100.00');
  assert.equal(report(entries, '2026-02-10')[1], 'Ahorn,0.00,60.00,0.00,0.00,0.00,60.00');
  assert.equal(report(entries, '2026-02-11')[1], 'Ahorn,70.00,50.00,0.00,0.00,0.00,120.00');
});

test('named: money goes to the invoice it names, although an older one is open', () => {
  const entries = [
    inv('R-1', '2026-01-01', '2026-01-31', 10000),
    inv('R-2', '2026-03-01', '2026-03-31', 5000),
    pay('P-1', '2026-03-05', 3000, 'R-2'),
    cred('C-1', '2026-03-06', 1000, 'R-2'),
  ];
  assert.equal(report(entries, '2026-03-10')[1], 'Ahorn,10.00,0.00,100.00,0.00,0.00,110.00');
});

test('named: what is too much goes on to the invoice that is due first', () => {
  const entries = [
    inv('R-3', '2026-03-01', '2026-03-31', 5000),
    inv('R-1', '2026-01-02', '2026-03-05', 10000),
    inv('R-2', '2026-01-01', '2026-01-31', 4000),
    pay('P-1', '2026-03-05', 10000, 'R-3'),
  ];
  // 50 for R-3, 40 for R-2 and the last 10 for R-1.
  assert.equal(report(entries, '2026-03-10')[1], 'Ahorn,0.00,90.00,0.00,0.00,0.00,90.00');
});

test('open: money without an invoice pays the one that is due first, whatever the order of the file', () => {
  const entries = [
    pay('P-1', '2026-01-03', 6000),
    inv('R-2', '2026-01-01', '2026-03-05', 5000),
    inv('R-1', '2026-01-02', '2026-01-15', 5000),
    cred('C-1', '2026-03-01', 500),
  ];
  assert.equal(report(entries, '2026-03-10')[1], 'Ahorn,0.00,35.00,0.00,0.00,0.00,35.00');
});

test('open: an unknown, a later or a foreign invoice number counts as no number', () => {
  const entries = [
    inv('R-1', '2026-01-01', '2026-03-05', 5000),
    inv('R-2', '2026-03-20', '2026-04-20', 5000),
    inv('R-3', '2026-01-01', '2026-03-05', 5000, 'Birke'),
    pay('P-1', '2026-01-05', 100, 'R-9'),
    pay('P-2', '2026-01-05', 200, 'R-2'),
    pay('P-3', '2026-01-05', 400, 'R-3'),
  ];
  assert.deepEqual(report(entries, '2026-03-10').slice(1), [
    'Ahorn,0.00,43.00,0.00,0.00,0.00,43.00',
    'Birke,0.00,50.00,0.00,0.00,0.00,50.00',
    'TOTAL,0.00,93.00,0.00,0.00,0.00,93.00',
  ]);
  // Ten days later R-2 exists, and P-2 is for it.
  assert.equal(report(entries, '2026-03-20')[1], 'Ahorn,48.00,45.00,0.00,0.00,0.00,93.00');
});

test('credit: money that no invoice needs', () => {
  const entries = [
    inv('R-1', '2026-01-01', '2026-01-31', 5000),
    pay('P-1', '2026-01-05', 5000, 'R-1'),
    pay('P-2', '2026-01-06', 5000, 'R-1'),
    cred('C-1', '2026-01-07', 123456),
    inv('R-4', '2026-01-01', '2026-01-31', 300, 'Birke'),
  ];
  assert.deepEqual(report(entries, '2026-01-10').slice(1), [
    'Ahorn,0.00,0.00,0.00,0.00,1284.56,-1284.56',
    'Birke,3.00,0.00,0.00,0.00,0.00,3.00',
    'TOTAL,3.00,0.00,0.00,0.00,1284.56,-1281.56',
  ]);
});

test('rows: settled customers are left out, the others are sorted by name', () => {
  const entries = [
    inv('R-1', '2026-01-01', '2026-01-31', 5000, 'Zeder'),
    inv('R-2', '2026-01-01', '2026-01-31', 5000, 'Eiche'),
    pay('P-1', '2026-01-02', 5000, undefined, 'Eiche'),
    inv('R-3', '2026-01-01', '2026-01-31', 5, 'Birke'),
  ];
  assert.deepEqual(report(entries, '2026-01-31'), [
    HEADER,
    'Birke,0.05,0.00,0.00,0.00,0.00,0.05',
    'Zeder,50.00,0.00,0.00,0.00,0.00,50.00',
    'TOTAL,50.05,0.00,0.00,0.00,0.00,50.05',
  ]);
});

test('rows: names with a comma or a quote are quoted, large amounts have no separators', () => {
  const entries = [
    inv('R-1', '2026-01-01', '2026-01-31', 123456789, 'Ahorn, Birke und Co'),
    inv('R-2', '2026-01-01', '2026-01-31', 100, 'Gasthof "Zur Linde"'),
    inv('R-3', '2026-01-01', '2026-01-31', 200, 'Nord\\Sud, Ltd'),
  ];
  assert.deepEqual(report(entries, '2026-01-31').slice(1, 4), [
    '"Ahorn, Birke und Co",1234567.89,0.00,0.00,0.00,0.00,1234567.89',
    '"Gasthof ""Zur Linde""",1.00,0.00,0.00,0.00,0.00,1.00',
    '"Nord\\Sud, Ltd",2.00,0.00,0.00,0.00,0.00,2.00',
  ]);
});

test('usage: a missing or impossible date is a wrong command line', () => {
  for (const args of [[], ['--as-of'], ['--as-of', '2026-02-30'], ['--as-of', '31.03.2026'], ['2026-03-31']]) {
    const { status, stdout, stderr } = cli('ageing', 'data/2026.json', ...args);
    assert.equal(status, 2, args.join(' '));
    assert.equal(stdout, '');
    assert.match(stderr, /ageing/);
  }
  assert.equal(cli('ageing', 'data/none.json', '--as-of', '2026-03-31').status, 1);
});
