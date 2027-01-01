import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileLog, MemoryLog } from '../src/log.js';
import { shelfList } from '../src/shelf-list.js';
import { Stock } from '../src/stock.js';

const MINUTE = 60_000;
const START = Date.UTC(2026, 4, 4, 9);
const setUp = (quantity = 10) => {
  const clock = { time: START, pass: (minutes) => (clock.time += minutes * MINUTE) };
  const log = new MemoryLog();
  const open = () => new Stock(log, { now: () => clock.time });
  const stock = open();
  stock.receive('pad', quantity);
  return { clock, log, open, stock };
};
const list = (stock, part = 'pad') => stock.holds(part).map((h) => [h.order, h.quantity, (h.until - START) / MINUTE]);

test('hold: parts are kept for an order and cannot be promised twice', () => {
  const { stock } = setUp();
  assert.deepEqual(stock.hold('o1', 'pad', 6), { order: 'o1', part: 'pad', quantity: 6, until: START + 30 * MINUTE });
  assert.equal(stock.available('pad'), 4);
  assert.equal(stock.onHand('pad'), 10);
  assert.throws(() => stock.hold('o2', 'pad', 5), { name: 'StockError', code: 'short' });
  stock.hold('o2', 'pad', 4, 10);
  assert.equal(stock.available('pad'), 0);
  assert.deepEqual(list(stock), [['o2', 4, 10], ['o1', 6, 30]]);
  assert.throws(() => stock.hold('o3', 'pad', 0), { code: 'bad-quantity' });
  assert.throws(() => stock.hold('o3', 'bell', 1), { code: 'short' });
  assert.equal(shelfList(stock), 'pad: 10');
});

test('hold: it is over at the moment it ends', () => {
  const { clock, stock } = setUp();
  stock.hold('o1', 'pad', 6, 10);
  stock.hold('o2', 'pad', 1, 20);
  clock.time = START + 10 * MINUTE - 1;
  assert.equal(stock.available('pad'), 3);
  clock.time = START + 10 * MINUTE;
  assert.equal(stock.available('pad'), 9);
  assert.deepEqual(list(stock), [['o2', 1, 20]]);
  stock.ship('o3', 'pad', 9);
  assert.throws(() => stock.ship('o1', 'pad', 1), { code: 'short' });
});

test('again: a second hold of the same order replaces the first', () => {
  const { clock, stock } = setUp();
  stock.hold('o1', 'pad', 6);
  clock.pass(20);
  // 4 are free, and the 6 of the order itself can be used for the new hold.
  assert.equal(stock.hold('o1', 'pad', 9).until, START + 50 * MINUTE);
  assert.deepEqual(list(stock), [['o1', 9, 50]]);
  stock.hold('o1', 'pad', 2, 5);
  assert.deepEqual(list(stock), [['o1', 2, 25]]);
  assert.equal(stock.available('pad'), 8);
});

test('again: a refused second hold leaves the first as it was, and the log too', () => {
  const { log, stock } = setUp();
  stock.hold('o1', 'pad', 6);
  stock.hold('o2', 'pad', 2);
  const lines = log.read().length;
  assert.throws(() => stock.hold('o1', 'pad', 9), { code: 'short' });
  assert.deepEqual(list(stock).sort(), [['o1', 6, 30], ['o2', 2, 30]]);
  assert.equal(log.read().length, lines);
});

test('again: an order can hold several parts', () => {
  const { stock } = setUp();
  stock.receive('bell', 3);
  stock.hold('o1', 'pad', 6);
  stock.hold('o1', 'bell', 1);
  stock.release('o1', 'bell');
  assert.deepEqual([stock.available('pad'), stock.available('bell')], [4, 3]);
});

test('ship: an order uses its own hold, and nobody else does', () => {
  const { clock, stock } = setUp();
  stock.hold('o1', 'pad', 7);
  assert.throws(() => stock.ship('o2', 'pad', 4), { name: 'StockError', code: 'short' });
  stock.ship('o2', 'pad', 3);
  clock.pass(5);
  stock.ship('o1', 'pad', 5);
  assert.deepEqual([stock.onHand('pad'), stock.available('pad')], [2, 0]);
  assert.deepEqual(list(stock), [['o1', 2, 30]]);
  stock.ship('o1', 'pad', 2);
  assert.deepEqual([stock.onHand('pad'), list(stock)], [0, []]);
});

test('ship: an order can take more than it holds, as far as parts are free', () => {
  const { stock } = setUp();
  stock.hold('o1', 'pad', 3);
  stock.hold('o2', 'pad', 4);
  assert.throws(() => stock.ship('o1', 'pad', 7), { code: 'short' });
  stock.ship('o1', 'pad', 5);
  assert.deepEqual([stock.onHand('pad'), stock.available('pad')], [5, 1]);
  assert.deepEqual(list(stock), [['o2', 4, 30]]);
});

test('release: ends a hold, and does nothing if there is none', () => {
  const { clock, stock } = setUp();
  stock.hold('o1', 'pad', 6);
  stock.release('o1', 'pad');
  assert.deepEqual([stock.available('pad'), list(stock)], [10, []]);
  stock.release('o1', 'pad');
  stock.release('o9', 'bell');
  stock.hold('o1', 'pad', 6, 1);
  clock.pass(1);
  stock.release('o1', 'pad');
  assert.equal(stock.available('pad'), 10);
});

test('restart: holds go on and end at the same moment as before', () => {
  const { clock, open, stock } = setUp();
  stock.hold('o1', 'pad', 6);
  stock.hold('o2', 'pad', 2, 90);
  clock.pass(20);
  stock.ship('o1', 'pad', 1);
  let again = open();
  assert.deepEqual(list(again), [['o1', 5, 30], ['o2', 2, 90]]);
  assert.equal(again.available('pad'), 2);
  clock.pass(10);
  again = open();
  assert.deepEqual(list(again), [['o2', 2, 90]]);
  again.release('o2', 'pad');
  assert.deepEqual(list(open()), []);
  assert.deepEqual([open().onHand('pad'), open().available('pad')], [9, 9]);
});

test('restart: long after everything is over, the log is still read', () => {
  const { clock, open, stock } = setUp(5);
  stock.hold('o1', 'pad', 5);
  stock.hold('o1', 'pad', 4, 60);
  stock.ship('o1', 'pad', 4);
  stock.hold('o2', 'pad', 1);
  clock.pass(24 * 60);
  const next = open();
  assert.deepEqual([next.onHand('pad'), next.available('pad'), list(next)], [1, 1, []]);
  next.ship('o3', 'pad', 1);
  assert.equal(open().onHand('pad'), 0);
});

test('restart: with a log file that an older version wrote', () => {
  const folder = mkdtempSync(join(tmpdir(), 'parts-'));
  try {
    const path = join(folder, 'stock.log');
    writeFileSync(
      path,
      '{"type":"received","part":"pad","quantity":8,"at":1700000000000}\n' +
        '{"type":"shipped","order":"o1","part":"pad","quantity":3,"at":1700000100000}\n',
    );
    const now = () => START;
    new Stock(new FileLog(path), { now }).hold('o1', 'pad', 4);
    const next = new Stock(new FileLog(path), { now });
    assert.deepEqual([next.onHand('pad'), next.available('pad'), list(next)], [5, 1, [['o1', 4, 30]]]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
