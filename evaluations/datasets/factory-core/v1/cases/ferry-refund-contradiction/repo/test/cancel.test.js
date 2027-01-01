import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelTicket } from '../src/cancel.js';

const ticket = (fare) => ({ id: 'T1', fare, cents: 2400, departsAt: '2026-06-01T12:00:00Z', status: 'valid' });
const at = (time) => new Date(`2026-06-01T${time}:00Z`);

test('refunds follow the fare', () => {
  for (const [fare, cents] of [['saver', 0], ['standard', 1920], ['flex', 2400]]) {
    const ledger = [];
    assert.equal(cancelTicket(ticket(fare), at('10:00'), ledger).refundedCents, cents);
    assert.deepEqual(ledger.map((l) => l.cents), cents ? [-cents] : []);
  }
});

test('nobody cancels after departure', () => {
  assert.throws(() => cancelTicket(ticket('flex'), at('12:00'), []), /has left/);
});

test('a ticket is cancelled once', () => {
  const done = cancelTicket(ticket('flex'), at('09:00'), []);
  assert.throws(() => cancelTicket(done, at('09:01'), []), /is cancelled/);
});
