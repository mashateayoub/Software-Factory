import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoice, overdue, quote } from '../src/index.js';

const mixer = { name: 'Mixer', dayRate: 2333 };
const lamp = { name: 'Lamp', dayRate: 410 };
const start = '2026-02-27T16:15';

test('quote gives the same days and amounts', () => {
  for (const [until, days, total] of [
    ['2026-02-27T16:15', 1, 2743],
    ['2026-02-28T17:15', 1, 2743],
    ['2026-02-28T17:16', 2, 5486],
    ['2026-03-05T18:00', 7, 13715],
    ['2026-03-07T17:15', 8, 16458],
    ['2026-03-07T17:16', 9, 19201],
  ]) {
    const q = quote({ items: [mixer, lamp], pickup: start, until });
    assert.equal(q.days, days, until);
    assert.equal(q.total, total, until);
    assert.equal(q.lines.length, 2);
  }
});
test('quote throws the same errors', () => {
  const q = (pickup, until) => () => quote({ items: [lamp], pickup, until });
  assert.throws(q(start, '2026-02-27T16:14'), { name: 'RangeError', message: 'the return is before the pickup' });
  assert.throws(q(start, 'x'), { name: 'TypeError', message: 'not a time: x' });
  assert.throws(q('y', start), { name: 'TypeError', message: 'not a time: y' });
});
test('invoice gives the same bill', () => {
  const rental = { id: 'R-31', items: [mixer, lamp], pickup: start, deposit: 6000 };
  assert.deepEqual(invoice({ ...rental, returned: '2026-02-28T17:15' }), {
    id: 'R-31',
    days: 1,
    lines: [
      { name: 'Mixer, 1 day', amount: 2333 },
      { name: 'Lamp, 1 day', amount: 410 },
    ],
    total: 2743,
    toPay: -3257,
  });
  const later = invoice({ ...rental, returned: '2026-02-28T17:16', deposit: undefined });
  assert.equal(later.days, 2);
  assert.equal(later.lines[1].name, 'Lamp, 2 days');
  assert.equal(later.toPay, 5486);
  assert.equal(invoice({ ...rental, returned: start }).days, 1);
});
test('invoice throws the same errors', () => {
  const bill = (returned) => () => invoice({ id: 'R-32', items: [lamp], pickup: start, returned });
  assert.throws(bill('2026-02-26T09:00'), {
    name: 'RangeError',
    message: 'rental R-32: the return is before the pickup',
  });
  assert.throws(bill('later'), { name: 'TypeError', message: 'not a time: later' });
});
test('overdue has no free minutes and starts at zero', () => {
  const rental = { id: 'R-40', items: [mixer, lamp], due: start };
  const none = { id: 'R-40', daysLate: 0, fee: 0, text: null };
  assert.deepEqual(overdue(rental, '2026-02-20T08:00'), none);
  assert.deepEqual(overdue(rental, start), none);
  for (const [now, daysLate, fee, text] of [
    ['2026-02-27T16:16', 1, 4115, 'Rental R-40 is 1 day late. Fee so far: 41.15'],
    ['2026-02-28T16:15', 1, 4115, 'Rental R-40 is 1 day late. Fee so far: 41.15'],
    ['2026-02-28T16:16', 2, 8229, 'Rental R-40 is 2 days late. Fee so far: 82.29'],
    ['2026-02-28T17:15', 2, 8229, 'Rental R-40 is 2 days late. Fee so far: 82.29'],
    ['2026-03-07T17:00', 9, 37031, 'Rental R-40 is 9 days late. Fee so far: 370.31'],
  ])
    assert.deepEqual(overdue(rental, now), { id: 'R-40', daysLate, fee, text }, now);
  assert.throws(() => overdue(rental, 'now'), { name: 'TypeError', message: 'not a time: now' });
});
