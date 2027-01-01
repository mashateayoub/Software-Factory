import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatAmount, parseAmount } from '../src/money.js';

test('reads amounts without rounding errors', () => {
  assert.equal(parseAmount('1.15', 'EUR'), 115);
  assert.equal(parseAmount('2.5', 'EUR'), 250);
  assert.equal(parseAmount('180', 'EUR'), 18000);
  for (const wrong of ['', '1.234', '-1', '1,50', undefined]) assert.throws(() => parseAmount(wrong, 'EUR'));
});

test('each currency has its own decimals', () => {
  assert.equal(parseAmount('1.5', 'KWD'), 1500);
  assert.equal(parseAmount('1200', 'JPY'), 1200);
  assert.equal(formatAmount(50, 'KWD'), '0.050');
  assert.equal(formatAmount(0, 'JPY'), '0');
  assert.throws(() => parseAmount('1.0', 'JPY'));
  assert.throws(() => parseAmount('1.234', 'USD'));
});

test('writes two decimals', () => {
  assert.equal(formatAmount(5, 'EUR'), '0.05');
  assert.equal(formatAmount(123450, 'EUR'), '1234.50');
});
