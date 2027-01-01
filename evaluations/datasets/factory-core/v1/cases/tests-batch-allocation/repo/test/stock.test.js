import { test } from 'node:test';
import assert from 'node:assert/strict';
import { take } from '../src/stock.js';

const batches = [
  { id: 'B-1', product: 'yeast', quantity: 5, expires: '2026-04-01' },
  { id: 'B-2', product: 'yeast', quantity: 8, expires: null },
];

test('subtracts picks and drops empty batches', () => {
  const left = take(batches, [
    { id: 'B-1', quantity: 5 },
    { id: 'B-2', quantity: 3 },
  ]);
  assert.deepEqual(
    left.map((b) => [b.id, b.quantity]),
    [['B-2', 5]],
  );
});

test('refuses to take more than there is', () => {
  assert.throws(() => take(batches, [{ id: 'B-1', quantity: 6 }]), RangeError);
});
