import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryLog } from '../src/log.js';
import { Stock } from '../src/stock.js';

const MINUTE = 60_000;
const setUp = () => {
  const clock = { time: 1_000_000 };
  const log = new MemoryLog();
  const open = () => new Stock(log, { now: () => clock.time });
  const stock = open();
  stock.receive('tube-28', 10);
  return { clock, log, open, stock };
};

test('holds parts until the time is over', () => {
  const { clock, stock } = setUp();
  assert.deepEqual(stock.hold('order-1', 'tube-28', 4), {
    order: 'order-1',
    part: 'tube-28',
    quantity: 4,
    until: 1_000_000 + 30 * MINUTE,
  });
  assert.equal(stock.available('tube-28'), 6);
  clock.time += 30 * MINUTE - 1;
  assert.equal(stock.available('tube-28'), 6);
  clock.time += 1;
  assert.equal(stock.available('tube-28'), 10);
  assert.deepEqual(stock.holds('tube-28'), []);
});

test('an order ships from its own hold and not from others', () => {
  const { stock } = setUp();
  stock.hold('order-1', 'tube-28', 7);
  assert.throws(() => stock.ship('order-2', 'tube-28', 4), { code: 'short' });
  stock.ship('order-1', 'tube-28', 5);
  assert.deepEqual([stock.onHand('tube-28'), stock.available('tube-28')], [5, 3]);
  stock.ship('order-1', 'tube-28', 4);
  assert.deepEqual([stock.available('tube-28'), stock.holds('tube-28')], [1, []]);
});

test('a second hold replaces the first, unless it is refused', () => {
  const { stock } = setUp();
  stock.hold('order-1', 'tube-28', 7);
  stock.hold('order-1', 'tube-28', 9, 5);
  assert.throws(() => stock.hold('order-1', 'tube-28', 11), { code: 'short' });
  assert.deepEqual(stock.holds('tube-28').map((h) => [h.quantity, h.until]), [[9, 1_000_000 + 5 * MINUTE]]);
  stock.release('order-1', 'tube-28');
  stock.release('order-1', 'tube-28');
  assert.equal(stock.available('tube-28'), 10);
});

test('a restart does not make a hold longer', () => {
  const { clock, open, stock } = setUp();
  stock.hold('order-1', 'tube-28', 4);
  clock.time += 20 * MINUTE;
  assert.deepEqual(open().holds('tube-28'), stock.holds('tube-28'));
  clock.time += 10 * MINUTE;
  assert.equal(open().available('tube-28'), 10);
});
