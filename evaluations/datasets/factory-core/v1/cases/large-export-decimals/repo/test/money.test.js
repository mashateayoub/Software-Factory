import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, parseMoney, sumByCurrency } from '../src/core/money.js';

test('amounts get the decimals of their currency', () => {
  assert.equal(formatMoney(1250, 'EUR'), '12.50');
  assert.equal(formatMoney(1250, 'JPY'), '1250');
  assert.equal(formatMoney(-12345, 'KWD'), '-12.345');
});

test('typed amounts become whole numbers', () => {
  assert.equal(parseMoney('12.5', 'EUR'), 1250);
  assert.equal(parseMoney('1250', 'JPY'), 1250);
  assert.throws(() => parseMoney('', 'EUR'), RangeError);
});

test('currencies are summed separately', () => {
  const rows = [
    { currency: 'EUR', x: 5 },
    { currency: 'JPY', x: 7 },
    { currency: 'EUR', x: 1 },
  ];
  assert.deepEqual(
    [...sumByCurrency(rows, 'x')],
    [
      ['EUR', 6],
      ['JPY', 7],
    ],
  );
});
