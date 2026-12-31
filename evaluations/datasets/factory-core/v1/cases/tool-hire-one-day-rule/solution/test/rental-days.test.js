import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chargeableDays } from '../src/rental-days.js';
import { invoice, overdue } from '../src/index.js';

const from = '2026-03-02T09:00';

test('counts started days with an hour of grace', () => {
  assert.equal(chargeableDays(from, from), 1);
  assert.equal(chargeableDays(from, '2026-03-03T10:00'), 1);
  assert.equal(chargeableDays(from, '2026-03-03T10:01'), 2);
});

test('the grace can be changed', () => {
  assert.equal(chargeableDays(from, '2026-03-03T09:01', { graceMinutes: 0 }), 2);
});

test('late returns have no grace', () => {
  assert.equal(overdue({ id: 'R-3', items: [], due: from }, '2026-03-03T09:30').daysLate, 2);
  assert.equal(overdue({ id: 'R-3', items: [], due: from }, from).daysLate, 0);
});

test('the invoice names the rental in the error', () => {
  assert.throws(() => invoice({ id: 'R-4', items: [], pickup: from, returned: '2026-03-01T09:00' }), {
    name: 'RangeError',
    message: 'rental R-4: the return is before the pickup',
  });
});
