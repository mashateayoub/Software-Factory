import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chargeableDays } from '../src/rental-days.js';

const from = '2026-05-04T08:30';

test('counts started periods of 24 hours, with 60 free minutes', () => {
  for (const [to, days] of [
    ['2026-05-04T08:30', 1],
    ['2026-05-04T08:31', 1],
    ['2026-05-05T08:30', 1],
    ['2026-05-05T09:30', 1],
    ['2026-05-05T09:31', 2],
    ['2026-05-06T09:30', 2],
    ['2026-05-06T09:31', 3],
    ['2026-05-18T08:30', 14],
    ['2026-05-18T12:00', 15],
  ])
    assert.equal(chargeableDays(from, to), days, to);
});
test('graceMinutes changes the free minutes', () => {
  assert.equal(chargeableDays(from, '2026-05-05T08:30', { graceMinutes: 0 }), 1);
  assert.equal(chargeableDays(from, '2026-05-05T08:31', { graceMinutes: 0 }), 2);
  assert.equal(chargeableDays(from, '2026-05-05T10:30', { graceMinutes: 120 }), 1);
  assert.equal(chargeableDays(from, '2026-05-05T10:31', { graceMinutes: 120 }), 2);
  assert.equal(chargeableDays(from, '2026-05-05T09:30', {}), 1);
  assert.equal(chargeableDays(from, from, { graceMinutes: 0 }), 1);
});
test('refuses a return before the pickup and a text that is not a time', () => {
  assert.throws(() => chargeableDays(from, '2026-05-04T08:29'), {
    name: 'RangeError',
    message: 'the return is before the pickup',
  });
  assert.throws(() => chargeableDays(from, 'soon'), { name: 'TypeError', message: 'not a time: soon' });
  assert.throws(() => chargeableDays('2026-05-04', from), { name: 'TypeError', message: 'not a time: 2026-05-04' });
});
