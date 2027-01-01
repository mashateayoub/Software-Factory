import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli.js';

function book(t) {
  const folder = mkdtempSync(join(tmpdir(), 'invoice-book-'));
  t.after(() => rmSync(folder, { recursive: true }));
  return (...args) => {
    const lines = [];
    const code = main([join(folder, 'book.json'), ...args], (x) => lines.push(x), (x) => lines.push(x));
    return { code, text: lines.join('\n') };
  };
}
const DATES = ['--issued', '2026-03-01', '--due', '2026-03-31'];

test('an invoice from start to paid', (t) => {
  const run = book(t);
  assert.equal(run('add', 'A-1', 'Mill Lane Bakery', ...DATES, '--line', 'Oven repair|1|180', '--line', 'Hinge|4|2.50').code, 0);
  assert.equal(run('summary', '--on', '2026-04-01').text, 'open 190.00 EUR, overdue 190.00 EUR');
  assert.match(run('pay', 'A-1', '100', '--on', '2026-03-20').text, /open 90\.00 EUR$/);
  assert.equal(run('customers').text, 'Mill Lane Bakery: 90.00 EUR');
  assert.equal(run('pay', 'A-1', '90.01').code, 2);
  run('pay', 'A-1', '90');
  assert.equal(run('summary').text, 'nothing open');
});

test('repeat copies the lines, not the payments', (t) => {
  const run = book(t);
  run('add', 'A-1', 'Quay Hotel', ...DATES, '--line', 'Service|1|60.00');
  run('pay', 'A-1', '60');
  assert.match(run('repeat', 'A-1', 'A-2', '--issued', '2026-04-01', '--due', '2026-04-30').text, /open 60\.00 EUR$/);
});

test('export', (t) => {
  const run = book(t);
  run('add', 'A-1', 'Reed, Oak & Co', ...DATES, '--line', 'Service|2|60.00');
  assert.equal(run('export').text, 'number,customer,issued,due,total,paid\nA-1,"Reed, Oak & Co",2026-03-01,2026-03-31,120.00,0.00');
});
