import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BookingDesk } from '../src/desk.js';

const open = () => new BookingDesk([{ id: 'kiln', title: 'Firing', seats: 5 }]);

test('refused changes leave the desk as it was', () => {
  const desk = open();
  desk.book('kiln', 'Ann', 4);
  assert.throws(() => desk.book('kiln', 'Bo', 2), { code: 'full' });
  assert.throws(() => desk.resize('b1', 6), { code: 'full' });
  assert.throws(() => desk.resize('b1', 0), { code: 'bad-seats' });
  assert.throws(() => desk.cancel('b9'), { code: 'unknown' });
  assert.equal(desk.book('kiln', 'Bo').id, 'b2');
  assert.deepEqual(desk.bookings('kiln').map((b) => [b.name, b.seats, b.status]), [
    ['Ann', 4, 'confirmed'],
    ['Bo', 1, 'confirmed'],
  ]);
});

test('returned bookings are copies', () => {
  const desk = open();
  desk.book('kiln', 'Ann', 2).seats = 5;
  desk.bookings('kiln')[0].status = 'gone';
  desk.workshops()[0].seats = 100;
  assert.equal(desk.freeSeats('kiln'), 3);
  assert.equal(desk.bookings('kiln')[0].status, 'confirmed');
});
