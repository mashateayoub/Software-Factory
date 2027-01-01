import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Calendar } from '../src/calendar.js';

const at = (hour) => `2026-06-01T${String(hour).padStart(2, '0')}:00`;
const calendar = () => new Calendar({ rooms: ['attic', 'garden'] });

test('bookings of one room do not overlap', () => {
  const c = calendar();
  c.book({ room: 'attic', from: at(9), to: at(11), title: 'Interviews' });
  assert.throws(() => c.book({ room: 'attic', from: at(10), to: at(12), title: 'Lunch' }), { code: 'conflict' });
  c.book({ room: 'attic', from: at(11), to: at(12), title: 'Lunch' });
  c.book({ room: 'garden', from: at(10), to: at(12), title: 'Yoga' });
  assert.deepEqual(c.all().map((b) => b.title), ['Interviews', 'Yoga', 'Lunch']);
});

test('wrong fields are named', () => {
  const good = { room: 'attic', from: at(9), to: at(11), title: 'Interviews' };
  for (const [field, value] of [['room', 'cellar'], ['from', 'nine'], ['from', '2026-02-30T09:00'], ['to', at(9)], ['title', ' ']])
    assert.throws(() => calendar().book({ ...good, [field]: value }), { code: 'invalid', field });
});

test('a cancelled booking frees the room', () => {
  const c = calendar();
  const { id } = c.book({ room: 'attic', from: at(9), to: at(11), title: 'Interviews' });
  assert.equal(c.cancel(id), true);
  assert.equal(c.cancel(id), false);
  c.book({ room: 'attic', from: at(9), to: at(11), title: 'Talks' });
});
