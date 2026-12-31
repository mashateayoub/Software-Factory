import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../src/allocate.js';
import { take } from '../src/stock.js';

test('the project still allocates and books', () => {
  const batches = [
    { id: 'a', product: 'salt', quantity: 4, expires: null },
    { id: 'b', product: 'salt', quantity: 6, expires: '2026-05-02' },
    { id: 'c', product: 'salt', quantity: 9, expires: '2026-05-01' },
  ];
  const { ok, picks } = allocate(batches, { product: 'salt', quantity: 7, shipOn: '2026-05-01' });
  assert.equal(ok, true);
  assert.deepEqual(picks, [
    { id: 'b', quantity: 6 },
    { id: 'a', quantity: 1 },
  ]);
  assert.deepEqual(take(batches, picks).map((b) => b.quantity), [3, 9]);
});
