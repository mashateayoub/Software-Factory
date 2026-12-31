import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockedDays, invoice, overdue, quote } from '../src/index.js';

const drill = { name: 'Drill', dayRate: 1200 };
const saw = { name: 'Saw', dayRate: 1850 };

test('quote: two started days', () => {
  const q = quote({ items: [drill, saw], pickup: '2026-03-02T09:00', until: '2026-03-03T17:00' });
  assert.deepEqual(q, {
    days: 2,
    lines: [
      { name: 'Drill', amount: 2400 },
      { name: 'Saw', amount: 3700 },
    ],
    total: 6100,
  });
});

test('quote: a week costs five days', () => {
  assert.equal(quote({ items: [drill], pickup: '2026-03-02T09:00', until: '2026-03-09T09:00' }).total, 6000);
});

test('invoice: subtracts the deposit', () => {
  const bill = invoice({
    id: 'R-1',
    items: [drill],
    pickup: '2026-03-02T09:00',
    returned: '2026-03-04T08:00',
    deposit: 5000,
  });
  assert.equal(bill.days, 2);
  assert.equal(bill.toPay, -2600);
});

test('overdue: a day and a bit is two days', () => {
  const r = overdue({ id: 'R-2', items: [drill], due: '2026-03-02T09:00' }, '2026-03-03T12:00');
  assert.equal(r.daysLate, 2);
  assert.equal(r.text, 'Rental R-2 is 2 days late. Fee so far: 36.00');
});

test('calendar: evening to morning blocks two days', () => {
  assert.deepEqual(blockedDays({ pickup: '2026-03-02T19:00', until: '2026-03-03T08:00' }), [
    '2026-03-02',
    '2026-03-03',
  ]);
});
