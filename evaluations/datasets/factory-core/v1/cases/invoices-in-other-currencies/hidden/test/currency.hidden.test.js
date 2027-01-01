import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLI = join(import.meta.dirname ?? new URL('.', import.meta.url).pathname, '../src/cli.js');
const DATES = ['--issued', '2026-03-01', '--due', '2026-03-31'];

function setup(t, content) {
  const folder = mkdtempSync(join(tmpdir(), 'invoice-hidden-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'book.json');
  if (content) writeFileSync(file, content);
  const run = (...args) => spawnSync(process.execPath, [CLI, file, ...args], { encoding: 'utf8', timeout: 20_000 });
  return {
    file,
    ok(...args) {
      const r = run(...args);
      assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
      return r.stdout.trimEnd();
    },
    /** Refused, and the book is what it was. */
    refused(...args) {
      const state = () => (existsSync(file) ? readFileSync(file, 'utf8') : '');
      const before = state();
      const r = run(...args);
      assert.equal(r.status, 2, `${args.join(' ')} was not refused: ${r.stdout}`);
      assert.match(r.stderr, /^error: /);
      assert.equal(r.stdout, '');
      assert.equal(state(), before);
    },
  };
}
const add = (book, number, customer, line, currency, dates = DATES) =>
  book.ok('add', number, customer, ...dates, '--line', line, ...(currency ? ['--currency', currency] : []));

const OLD_BOOK = JSON.stringify({
  version: 1,
  invoices: [
    {
      number: 'OLD-1',
      customer: 'Quay Hotel',
      issuedOn: '2026-01-01',
      dueOn: '2026-01-31',
      lines: [{ text: 'Service', quantity: 2, unitPrice: 6050 }],
      payments: [{ on: '2026-01-05', amount: 100 }],
    },
  ],
});

test('add: takes the four currencies in any letter case', (t) => {
  const book = setup(t);
  assert.match(add(book, 'U-1', 'Harbour Inn', 'Service|2|60.50', 'USD'), /total 121\.00 USD, paid 0\.00 USD, open 121\.00 USD$/);
  assert.match(add(book, 'J-1', 'Harbour Inn', 'Service|2|60', 'jpy'), /total 120 JPY, paid 0 JPY, open 120 JPY$/);
  assert.match(add(book, 'K-1', 'Harbour Inn', 'Service|2|1.250', 'Kwd'), /total 2\.500 KWD, paid 0\.000 KWD, open 2\.500 KWD$/);
  assert.match(add(book, 'E-1', 'Harbour Inn', 'Service|2|1.25', 'eur'), /open 2\.50 EUR$/);
  assert.match(add(book, 'E-2', 'Harbour Inn', 'Service|2|1.25'), /open 2\.50 EUR$/);
  assert.match(book.ok('show', 'J-1'), /2 x Service at 60 JPY\n/);
});
test('add: refuses other codes', (t) => {
  const book = setup(t);
  for (const code of ['CHF', 'EURO', 'EU', 'toString', 'constructor'])
    book.refused('add', 'X-1', 'Harbour Inn', ...DATES, '--line', 'Service|1|60', `--currency=${code}`);
  book.refused('show', 'X-1');
});

test('decimals: small amounts and missing decimals', (t) => {
  const book = setup(t);
  assert.match(add(book, 'K-1', 'Harbour Inn', 'Screw|1|0.05', 'KWD'), /1 x Screw at 0\.050 KWD\ntotal 0\.050 KWD/);
  assert.match(add(book, 'K-2', 'Harbour Inn', 'Screw|1|1.5', 'KWD'), /open 1\.500 KWD$/);
  assert.match(add(book, 'K-3', 'Harbour Inn', 'Screw|1|7', 'KWD'), /open 7\.000 KWD$/);
  assert.match(add(book, 'K-4', 'Harbour Inn', 'Screw|3|0.001', 'KWD'), /open 0\.003 KWD$/);
  assert.match(add(book, 'J-1', 'Harbour Inn', 'Screw|1|5', 'JPY'), /at 5 JPY\ntotal 5 JPY, paid 0 JPY, open 5 JPY$/);
  assert.match(book.ok('pay', 'K-2', '0.25', '--on', '2026-03-02'), /paid 0\.250 KWD, open 1\.250 KWD$/);
  assert.match(book.ok('pay', 'J-1', '2', '--on', '2026-03-02'), /paid 2 JPY, open 3 JPY$/);
});
test('decimals: too many are refused', (t) => {
  const book = setup(t);
  const line = (price, code) =>
    book.refused('add', 'X-1', 'Harbour Inn', ...DATES, '--line', `Service|1|${price}`, '--currency', code);
  line('60.5', 'JPY');
  line('60.00', 'JPY');
  line('60.555', 'USD');
  line('60.5555', 'KWD');
  add(book, 'J-1', 'Harbour Inn', 'Service|1|500', 'JPY');
  add(book, 'E-1', 'Harbour Inn', 'Service|1|500');
  book.refused('pay', 'J-1', '10.5');
  book.refused('pay', 'E-1', '10.555');
});

test('older book: is in EUR and works with every command', (t) => {
  const book = setup(t, OLD_BOOK);
  assert.match(book.ok('show', 'OLD-1'), /2 x Service at 60\.50 EUR\ntotal 121\.00 EUR, paid 1\.00 EUR, open 120\.00 EUR$/);
  assert.equal(book.ok('customers'), 'Quay Hotel: 120.00 EUR');
  assert.equal(book.ok('export').split('\n')[1], 'OLD-1,Quay Hotel,2026-01-01,2026-01-31,121.00,1.00,EUR');
  assert.match(book.ok('repeat', 'OLD-1', 'NEW-1', ...DATES), /open 121\.00 EUR$/);
  assert.match(book.ok('pay', 'OLD-1', '20', '--currency', 'EUR'), /open 100\.00 EUR$/);
  book.refused('pay', 'OLD-1', '20', '--currency', 'USD');
  add(book, 'U-1', 'Quay Hotel', 'Service|1|10', 'USD');
  assert.equal(book.ok('customers'), 'Quay Hotel: 221.00 EUR\nQuay Hotel: 10.00 USD');
  assert.equal(book.ok('summary', '--on', '2026-03-31'), 'open 221.00 EUR, overdue 100.00 EUR\nopen 10.00 USD, overdue 0.00 USD');
});

test('repeat: keeps the currency', (t) => {
  const book = setup(t);
  add(book, 'J-1', 'Harbour Inn', 'Service|1|500', 'JPY');
  assert.match(book.ok('repeat', 'J-1', 'J-2', ...DATES), /open 500 JPY$/);
  assert.match(book.ok('show', 'J-2'), /at 500 JPY\n/);
});

test('pay: another currency is refused', (t) => {
  const book = setup(t);
  add(book, 'U-1', 'Harbour Inn', 'Service|1|500', 'USD');
  book.refused('pay', 'U-1', '10', '--currency', 'EUR');
  book.refused('pay', 'U-1', '10', '--currency', 'CHF');
  assert.match(book.ok('pay', 'U-1', '10', '--currency', 'usd'), /paid 10\.00 USD, open 490\.00 USD$/);
  assert.match(book.ok('pay', 'U-1', '10'), /paid 20\.00 USD, open 480\.00 USD$/);
  book.refused('pay', 'U-1', '480.01');
});

test('sums: customers and summary keep currencies apart', (t) => {
  const book = setup(t);
  const LATER = ['--issued', '2026-03-01', '--due', '2026-05-31'];
  add(book, '1', 'Quay Hotel', 'Service|1|100', 'USD');
  add(book, '2', 'Harbour Inn', 'Service|1|700', 'JPY');
  add(book, '3', 'Quay Hotel', 'Service|1|50.50');
  add(book, '4', 'Quay Hotel', 'Service|1|25', 'USD', LATER);
  add(book, '5', 'Harbour Inn', 'Service|1|1.5', 'KWD');
  add(book, '6', 'Harbour Inn', 'Service|1|80', 'JPY', LATER);
  assert.equal(
    book.ok('customers'),
    ['Harbour Inn: 780 JPY', 'Harbour Inn: 1.500 KWD', 'Quay Hotel: 50.50 EUR', 'Quay Hotel: 125.00 USD'].join('\n'),
  );
  book.ok('pay', '5', '1.5');
  assert.equal(
    book.ok('summary', '--on', '2026-04-01'),
    ['open 50.50 EUR, overdue 50.50 EUR', 'open 780 JPY, overdue 700 JPY', 'open 125.00 USD, overdue 100.00 USD'].join('\n'),
  );
  for (const [n, amount] of [['1', '100'], ['2', '700'], ['3', '50.5'], ['4', '25'], ['6', '80']]) book.ok('pay', n, amount);
  assert.equal(book.ok('summary', '--on', '2026-04-01'), 'nothing open');
  assert.equal(book.ok('customers'), '');
});

test('export: has the currency at the end', (t) => {
  const book = setup(t);
  add(book, '1', 'Reed, Oak & Co', 'Service|2|100', 'USD');
  add(book, '2', 'Harbour Inn', 'Service|1|700', 'JPY');
  add(book, '3', 'Harbour Inn', 'Service|1|0.075', 'KWD');
  book.ok('pay', '2', '200');
  assert.equal(
    book.ok('export'),
    [
      'number,customer,issued,due,total,paid,currency',
      '1,"Reed, Oak & Co",2026-03-01,2026-03-31,200.00,0.00,USD',
      '2,Harbour Inn,2026-03-01,2026-03-31,700,200,JPY',
      '3,Harbour Inn,2026-03-01,2026-03-31,0.075,0.000,KWD',
    ].join('\n'),
  );
});

test('keeps: invoices in EUR as they were', (t) => {
  const book = setup(t);
  assert.equal(
    add(book, 'A-1', 'Mill Lane Bakery', 'Oven repair|1|180'),
    'A-1 Mill Lane Bakery\nissued 2026-03-01, due 2026-03-31\n  1 x Oven repair at 180.00 EUR\ntotal 180.00 EUR, paid 0.00 EUR, open 180.00 EUR',
  );
  assert.equal(book.ok('summary', '--on', '2026-03-31'), 'open 180.00 EUR, overdue 0.00 EUR');
  assert.equal(book.ok('summary', '--on', '2026-04-01'), 'open 180.00 EUR, overdue 180.00 EUR');
  assert.equal(book.ok('customers'), 'Mill Lane Bakery: 180.00 EUR');
  book.refused('pay', 'A-1', '180.01');
  book.refused('pay', 'A-1', '0');
  book.refused('add', 'A-1', 'Mill Lane Bakery', ...DATES, '--line', 'Oven repair|1|180');
  book.refused('add', 'A-2', 'Mill Lane Bakery', ...DATES, '--line', 'Oven repair|1|1,80');
  book.ok('pay', 'A-1', '180');
  assert.equal(book.ok('summary', '--on', '2026-04-01'), 'nothing open');
});
