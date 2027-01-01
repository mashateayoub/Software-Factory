import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BookingDesk } from '../src/desk.js';
import { overview } from '../src/overview.js';

const open = () =>
  new BookingDesk([
    { id: 'glaze', title: 'Glazing for beginners', seats: 8 },
    { id: 'lathe', title: 'Wood turning', seats: 4 },
  ]);

test('books seats and gives them back', () => {
  const desk = open();
  const ines = desk.book('glaze', 'Ines', 3);
  assert.deepEqual(ines, { id: 'b1', workshop: 'glaze', name: 'Ines', seats: 3, status: 'confirmed' });
  assert.equal(desk.book('glaze', 'Tom').seats, 1);
  assert.equal(desk.freeSeats('glaze'), 4);
  assert.equal(desk.cancel('b1').status, 'cancelled');
  assert.equal(desk.freeSeats('glaze'), 7);
  assert.throws(() => desk.cancel('b1'), { code: 'unknown' });
});

test('refuses a party that does not fit', () => {
  const desk = open();
  desk.book('lathe', 'Ines', 3);
  assert.throws(() => desk.book('lathe', 'Tom', 2), { name: 'BookingError', code: 'full' });
  assert.throws(() => desk.resize('b1', 5), { code: 'full' });
  assert.equal(desk.resize('b1', 4).seats, 4);
  assert.throws(() => desk.book('lathe', 'Tom', 0), { code: 'bad-seats' });
  assert.throws(() => desk.book('knitting', 'Tom'), { code: 'unknown' });
});

test('the overview shows what is left', () => {
  const desk = open();
  desk.book('lathe', 'Ines', 4);
  desk.book('glaze', 'Tom', 2);
  assert.equal(overview(desk), 'Glazing for beginners: 6 of 8 seats free\nWood turning: full');
});

test('confirms waiting parties in order, and nobody overtakes', () => {
  const calls = [];
  const desk = new BookingDesk([{ id: 'lathe', title: 'Wood turning', seats: 4 }], {
    onConfirmed: (b) => calls.push([b.name, b.status, desk.freeSeats('lathe')]),
  });
  desk.book('lathe', 'Ines', 3);
  assert.equal(desk.book('lathe', 'Tom', 3, { waitlist: true }).status, 'waiting');
  assert.equal(desk.book('lathe', 'Ada', 1, { waitlist: true }).status, 'waiting');
  assert.throws(() => desk.book('lathe', 'Kim', 1), { code: 'full' });
  assert.throws(() => desk.book('lathe', 'Kim', 5, { waitlist: true }), { code: 'too-big' });
  assert.equal(overview(desk), 'Wood turning: 1 of 4 seats free, 2 parties waiting');
  desk.cancel('b1');
  assert.deepEqual(calls, [['Tom', 'confirmed', 0], ['Ada', 'confirmed', 0]]);
});

test('the line moves when the first waiting party leaves or shrinks', () => {
  for (const change of [(d) => d.cancel('b2'), (d) => d.resize('b2', 1)]) {
    const desk = open();
    desk.book('lathe', 'Ines', 2);
    desk.book('lathe', 'Tom', 3, { waitlist: true });
    desk.book('lathe', 'Ada', 1, { waitlist: true });
    change(desk);
    assert.deepEqual(desk.waiting('lathe'), []);
    assert.equal(desk.bookings('lathe').at(-1).name, 'Ada');
  }
});
