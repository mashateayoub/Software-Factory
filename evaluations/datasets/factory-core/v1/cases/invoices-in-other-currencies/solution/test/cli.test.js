import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli.js';

function book(t, content) {
  const folder = mkdtempSync(join(tmpdir(), 'invoice-book-'));
  t.after(() => rmSync(folder, { recursive: true }));
  if (content) writeFileSync(join(folder, 'book.json'), JSON.stringify(content));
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

test('currencies stay apart', (t) => {
  const run = book(t);
  run('add', 'A-1', 'Quay Hotel', ...DATES, '--line', 'Service|1|60.00', '--currency', 'usd');
  run('add', 'A-2', 'Quay Hotel', ...DATES, '--line', 'Service|1|700', '--currency', 'JPY');
  assert.equal(run('customers').text, 'Quay Hotel: 700 JPY\nQuay Hotel: 60.00 USD');
  assert.equal(run('summary', '--on', '2026-03-31').text, 'open 700 JPY, overdue 0 JPY\nopen 60.00 USD, overdue 0.00 USD');
  assert.match(run('repeat', 'A-2', 'A-3', ...DATES).text, /open 700 JPY$/);
  assert.equal(run('pay', 'A-1', '10', '--currency', 'EUR').code, 2);
  assert.match(run('pay', 'A-1', '10', '--currency', 'USD').text, /open 50\.00 USD$/);
  assert.equal(run('add', 'A-4', 'Quay Hotel', ...DATES, '--line', 'Service|1|1', '--currency', 'CHF').code, 2);
});

test('a book without currencies is in EUR', (t) => {
  const old = { number: 'A-1', customer: 'Quay Hotel', issuedOn: '2026-01-01', dueOn: '2026-01-31', lines: [{ text: 'Service', quantity: 1, unitPrice: 6000 }], payments: [] };
  const run = book(t, { version: 1, invoices: [old] });
  assert.match(run('show', 'A-1').text, /open 60\.00 EUR$/);
  assert.match(run('repeat', 'A-1', 'A-2', ...DATES).text, /open 60\.00 EUR$/);
});

test('export', (t) => {
  const run = book(t);
  run('add', 'A-1', 'Reed, Oak & Co', ...DATES, '--line', 'Service|2|60.00');
  assert.equal(run('export').text, 'number,customer,issued,due,total,paid,currency\nA-1,"Reed, Oak & Co",2026-03-01,2026-03-31,120.00,0.00,EUR');
});
