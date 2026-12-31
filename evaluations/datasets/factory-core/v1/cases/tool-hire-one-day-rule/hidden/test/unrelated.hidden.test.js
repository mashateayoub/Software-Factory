import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as hire from '../src/index.js';
import { itemPrice } from '../src/prices.js';
import { parseTime } from '../src/time.js';

test('the package still offers the same functions', () => {
  for (const name of ['quote', 'invoice', 'overdue', 'blockedDays']) assert.equal(typeof hire[name], 'function', name);
});
test('the calendar still counts calendar days', () => {
  assert.deepEqual(hire.blockedDays({ pickup: '2026-02-28T23:50', until: '2026-03-01T00:00' }), ['2026-02-28', '2026-03-01']);
  assert.deepEqual(hire.blockedDays({ pickup: '2026-02-28T08:00', until: '2026-02-28T18:00' }), ['2026-02-28']);
});
test('weeks and times work as before', () => {
  assert.deepEqual([5, 6, 7, 8, 13, 14].map((d) => itemPrice({ dayRate: 100 }, d)), [500, 500, 500, 600, 1000, 1000]);
  assert.equal(parseTime('2026-03-01T00:00') - parseTime('2026-02-28T00:00'), 86_400_000);
});
