import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parseLedger } from '../src/ledger.js';
import { money } from '../src/money.js';

const run = (...args) => spawnSync(process.execPath, ['src/main.js', ...args], { encoding: 'utf8' });

test('balance lists every customer by name', () => {
  assert.equal(
    run('balance', 'data/2026.json').stdout,
    'Bakery Nord: 1,235.50\nCafe Klee: -0.50\nHotel Lindenhof: 1,600.00\n',
  );
});

test('invoice shows the entries that name it', () => {
  assert.equal(
    run('invoice', 'data/2026.json', 'R-1002').stdout,
    'R-1002  Hotel Lindenhof  due 2026-02-19  3,100.00\n  2026-03-02  payment P-202  -1,500.00\n',
  );
});

test('a wrong command line is exit code 2, a wrong file is 1', () => {
  assert.equal(run('balances', 'data/2026.json').status, 2);
  assert.equal(run('balance', 'data/none.json').status, 1);
});

test('checks the entries', () => {
  const entry = { type: 'payment', number: 'P-1', customer: 'Cafe Klee', date: '2026-02-30', cents: 100 };
  assert.throws(() => parseLedger({ entries: [entry] }), /entry 1: date is not a date/);
});

test('money groups thousands', () => {
  assert.deepEqual([5, -123456, 123456789].map(money), ['0.05', '-1,234.56', '1,234,567.89']);
});
