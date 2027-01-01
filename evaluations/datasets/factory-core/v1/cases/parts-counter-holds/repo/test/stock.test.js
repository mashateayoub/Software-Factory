import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryLog } from '../src/log.js';
import { shelfList } from '../src/shelf-list.js';
import { Stock } from '../src/stock.js';

test('receives and ships', () => {
  const stock = new Stock(new MemoryLog());
  stock.receive('chain-11s', 20);
  stock.ship('order-81', 'chain-11s', 2);
  assert.equal(stock.onHand('chain-11s'), 18);
  assert.equal(stock.available('chain-11s'), 18);
  assert.equal(stock.available('tube-28'), 0);
});

test('a refused change is not in the log', () => {
  const log = new MemoryLog();
  const stock = new Stock(log, { now: () => 5 });
  stock.receive('tube-28', 1);
  assert.throws(() => stock.ship('order-82', 'tube-28', 2), { name: 'StockError', code: 'short' });
  assert.throws(() => stock.receive('tube-28', 0.5), { code: 'bad-quantity' });
  assert.deepEqual(log.read(), [{ type: 'received', part: 'tube-28', quantity: 1, at: 5 }]);
});

test('a new stock continues from the log', () => {
  const log = new MemoryLog();
  const before = new Stock(log);
  before.receive('tube-28', 3);
  before.receive('chain-11s', 1);
  before.ship('order-83', 'tube-28', 3);
  assert.equal(shelfList(new Stock(log)), 'chain-11s: 1\ntube-28: 0');
});
