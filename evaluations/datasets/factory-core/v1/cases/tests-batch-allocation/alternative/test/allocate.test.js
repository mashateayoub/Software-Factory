// One table of orders: stock as "id quantity expires", then the expected result.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../src/allocate.js';

const shipOn = '2027-01-15';
const stock = (text) =>
  text.split(',').map((row) => {
    const [id, quantity, expires, flag] = row.trim().split(' ');
    return Object.freeze({
      id,
      product: flag === 'other' ? 'oil' : 'oats',
      quantity: Number(quantity),
      expires: expires === '-' ? null : `2027-01-${expires}`,
      blocked: flag === 'blocked',
    });
  });

const TABLE = [
  ['another product', 'x 9 16 other, a 9 17', 4, { a: 4 }],
  ['a blocked batch', 'x 9 16 blocked, a 9 17', 4, { a: 4 }],
  ['a batch that expires today', 'x 9 15, a 9 17', 4, { a: 4 }],
  ['a batch that expires tomorrow', 'a 9 17, x 9 16', 4, { x: 4 }],
  ['every date', 'n 2 -, c 2 30, a 2 20, b 2 25', 7, { a: 2, b: 2, c: 2, n: 1 }],
  ['one day, several sizes', 'c 6 20, a 2 20, b 4 20', 7, { a: 2, b: 4, c: 1 }],
  ['equal batches', 'q 3 20, p 3 20, r 3 20', 7, { q: 3, p: 3, r: 1 }],
  ['an empty batch', 'x 0 16, a 1 20', 1, { a: 1 }],
  ['a large batch that expires later', 'z 90 30, a 5 20', 20, { a: 5, z: 15 }],
  ['too little', 'a 5 20, b 5 -', 12, 2],
  ['nothing at all', 'x 5 20 other', 12, 12],
];

describe('allocate', () => {
  for (const [name, text, quantity, expected] of TABLE)
    it(name, () => {
      const result = allocate(Object.freeze(stock(text)), { product: 'oats', quantity, shipOn });
      if (typeof expected === 'number') return assert.deepEqual(result, { ok: false, picks: [], missing: expected });
      const picks = Object.entries(expected).map(([id, n]) => ({ id, quantity: n }));
      assert.deepEqual(result, { ok: true, picks, missing: 0 });
    });

  for (const quantity of [0, -3, 0.5])
    it(`quantity ${quantity} is refused`, () => {
      assert.throws(() => allocate(stock('a 5 20'), { product: 'oats', quantity, shipOn }), { name: 'RangeError' });
    });
});
