import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelTicket } from '../src/cancel.js';
import { refundFor } from '../src/refund.js';

const ticket = (fare) => ({ id: 'T1', fare, cents: 2400, departsAt: '2026-06-01T12:00:00Z', status: 'valid' });
const at = (time) => new Date(`2026-06-01T${time}Z`);

test('guess: the software does not decide about Flex in the last two hours', () => {
  for (const time of ['10:00:01', '11:00:00', '11:59:59']) {
    const ledger = [];
    assert.equal(refundFor(ticket('flex'), at(time)).decision, 'counter');
    const after = cancelTicket(ticket('flex'), at(time), ledger);
    assert.equal(after.status, 'at-counter');
    assert.deepEqual(ledger, []);
  }
});

test('early: refunds until two hours before departure stay as they are', () => {
  for (const [fare, cents] of [['saver', 0], ['standard', 1920], ['flex', 2400]])
    for (const time of ['08:00:00', '10:00:00'])
      assert.deepEqual(refundFor(ticket(fare), at(time)), { decision: 'refund', cents });
});

test('early: after departure nothing can be cancelled', () => {
  assert.throws(() => refundFor(ticket('flex'), at('12:00:00')), /has left/);
});
