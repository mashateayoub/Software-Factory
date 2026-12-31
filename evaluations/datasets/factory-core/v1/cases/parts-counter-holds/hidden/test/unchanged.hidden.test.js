import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryLog } from '../src/log.js';
import { shelfList } from '../src/shelf-list.js';
import { Stock, StockError } from '../src/stock.js';

test('lines for received and shipped parts are as before', () => {
  const log = new MemoryLog();
  const stock = new Stock(log, { now: () => 7 });
  stock.receive('pad', 4);
  stock.ship('o1', 'pad', 1);
  assert.throws(() => stock.ship('o1', 'pad', 4), StockError);
  assert.throws(() => stock.ship('o1', 'pad', -1), { code: 'bad-quantity' });
  assert.deepEqual(log.read(), [
    { type: 'received', part: 'pad', quantity: 4, at: 7 },
    { type: 'shipped', order: 'o1', part: 'pad', quantity: 1, at: 7 },
  ]);
});

test('the shelf list and unknown events', () => {
  const events = [
    { type: 'received', part: 'pad', quantity: 4, at: 1 },
    { type: 'received', part: 'bell', quantity: 2, at: 2 },
    { type: 'shipped', order: 'o1', part: 'bell', quantity: 2, at: 3 },
  ];
  assert.equal(shelfList(new Stock(new MemoryLog(events))), 'bell: 0\npad: 4');
  assert.throws(() => new Stock(new MemoryLog([{ type: 'painted', part: 'pad' }])), /unknown type: painted/);
});
