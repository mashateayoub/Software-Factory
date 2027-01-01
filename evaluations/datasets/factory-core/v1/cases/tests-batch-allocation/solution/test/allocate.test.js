import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../src/allocate.js';

const batch = (id, quantity, expires = '2026-06-30', more = {}) => ({ id, product: 'rye', quantity, expires, ...more });
const order = (quantity) => ({ product: 'rye', quantity, shipOn: '2026-06-10' });
const used = (batches, quantity) => {
  const result = allocate(batches, order(quantity));
  assert.equal(result.ok, true);
  assert.equal(result.missing, 0);
  return result.picks.map((p) => `${p.id}:${p.quantity}`).join(' ');
};

test('rule 1: only the ordered product', () => {
  assert.equal(used([batch('wheat', 9, '2026-06-12', { product: 'wheat' }), batch('a', 9)], 5), 'a:5');
});

test('rule 2: no blocked batches', () => {
  assert.equal(used([batch('b', 9, '2026-06-12', { blocked: true }), batch('a', 9, '2026-06-30', { blocked: false })], 5), 'a:5');
});

test('rule 3: usable until the day before it expires', () => {
  assert.equal(used([batch('last-day', 2, '2026-06-11')], 2), 'last-day:2');
  for (const expires of ['2026-06-10', '2026-06-09']) assert.equal(allocate([batch('a', 2, expires)], order(2)).ok, false);
});

test('rule 4: first the batch that expires first, at last those that do not expire', () => {
  const batches = [batch('never', 1, null), batch('late', 1, '2026-08-01'), batch('soon', 1, '2026-06-20')];
  assert.equal(used(batches, 3), 'soon:1 late:1 never:1');
});

test('rule 5: on the same day the smallest quantity, then the given order', () => {
  assert.equal(used([batch('big', 8), batch('small', 3), batch('middle', 5)], 9), 'small:3 middle:5 big:1');
  assert.equal(used([batch('first', 4), batch('second', 4)], 5), 'first:4 second:1');
  assert.equal(used([batch('first', 4, null), batch('second', 3, null)], 4), 'second:3 first:1');
});

test('rule 6: a batch is emptied before the next one, in the order of use', () => {
  assert.equal(used([batch('large', 50, '2026-07-01'), batch('soon', 3, '2026-06-20')], 10), 'soon:3 large:7');
  assert.equal(used([batch('exact', 3, '2026-06-20'), batch('next', 3)], 3), 'exact:3');
  assert.equal(used([batch('empty', 0, '2026-06-20'), batch('next', 3)], 3), 'next:3');
});

test('rule 7: completely or not at all', () => {
  assert.deepEqual(allocate([batch('a', 4), batch('b', 3)], order(10)), { ok: false, picks: [], missing: 3 });
  assert.deepEqual(allocate([], order(10)), { ok: false, picks: [], missing: 10 });
});

test('rule 8: the quantity is a whole number above 0', () => {
  for (const quantity of [0, -1, 1.5, NaN]) assert.throws(() => allocate([batch('a', 9)], order(quantity)), RangeError);
});

test('rule 9: the list and its batches stay as they are', () => {
  const batches = [batch('b', 4, null), batch('a', 5)];
  const before = structuredClone(batches);
  allocate(batches, order(7));
  assert.deepEqual(batches, before);
});
