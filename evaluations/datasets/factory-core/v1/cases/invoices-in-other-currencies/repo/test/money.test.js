import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatAmount, parseAmount } from '../src/money.js';

test('reads amounts without rounding errors', () => {
  assert.equal(parseAmount('1.15'), 115);
  assert.equal(parseAmount('2.5'), 250);
  assert.equal(parseAmount('180'), 18000);
  for (const wrong of ['', '1.234', '-1', '1,50', undefined]) assert.throws(() => parseAmount(wrong));
});

test('writes two decimals', () => {
  assert.equal(formatAmount(5), '0.05');
  assert.equal(formatAmount(123450), '1234.50');
});
