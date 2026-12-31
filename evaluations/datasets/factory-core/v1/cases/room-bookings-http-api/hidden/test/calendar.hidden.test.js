import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Calendar } from '../src/calendar.js';

test('the calendar works as before', () => {
  const calendar = new Calendar({ rooms: ['attic', 'garden'] });
  const slot = { room: 'attic', from: '2026-06-01T09:00', to: '2026-06-01T10:00', title: ' Interviews ' };
  const booking = calendar.book(slot);
  assert.deepEqual({ ...booking }, { ...slot, id: booking.id, title: 'Interviews' });
  assert.deepEqual(calendar.get(booking.id), booking);
  assert.throws(() => calendar.book(slot), { code: 'conflict' });
  assert.throws(() => calendar.book({ ...slot, room: 'cellar' }), { code: 'invalid', field: 'room' });
  const early = calendar.book({ ...slot, room: 'garden', from: '2026-06-01T08:00' });
  assert.deepEqual(calendar.all().map((b) => b.id), [early.id, booking.id]);
  assert.equal(calendar.cancel(booking.id), true);
  assert.equal(calendar.cancel(booking.id), false);
  assert.equal(calendar.get(booking.id), undefined);
});
