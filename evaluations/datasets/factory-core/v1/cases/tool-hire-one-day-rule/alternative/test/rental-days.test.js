import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chargeableDays } from '../src/rental-days.js';

for (const [to, graceMinutes, days] of [
  ['2026-03-02T09:00', 60, 1],
  ['2026-03-03T10:00', 60, 1],
  ['2026-03-03T10:01', 60, 2],
  ['2026-03-03T09:00', 0, 1],
  ['2026-03-03T09:01', 0, 2],
])
  test(`until ${to} with ${graceMinutes} minutes of grace: ${days}`, () => {
    assert.equal(chargeableDays('2026-03-02T09:00', to, { graceMinutes }), days);
  });
