import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BookingDesk } from '../src/desk.js';
import { overview } from '../src/overview.js';

const WAIT = { waitlist: true };
const setUp = (seats = 6) => {
  const calls = [];
  const desk = new BookingDesk(
    [
      { id: 'kiln', title: 'Firing', seats },
      { id: 'loom', title: 'Weaving', seats: 2 },
    ],
    { onConfirmed: (b) => calls.push({ ...b, free: desk.freeSeats('kiln'), waiting: names(desk.waiting('kiln')) }) },
  );
  return { desk, calls };
};
const names = (bookings) => bookings.map((b) => b.name);
const state = (desk) => [names(desk.bookings('kiln')), names(desk.waiting('kiln')), desk.freeSeats('kiln')];

test('join: a party that does not fit waits, one that fits is confirmed', () => {
  const { desk, calls } = setUp();
  assert.equal(desk.book('kiln', 'Ann', 4, WAIT).status, 'confirmed');
  assert.deepEqual(desk.book('kiln', 'Bo', 3, WAIT), {
    id: 'b2',
    workshop: 'kiln',
    name: 'Bo',
    seats: 3,
    status: 'waiting',
  });
  assert.deepEqual(state(desk), [['Ann'], ['Bo'], 2]);
  assert.equal(desk.waiting('kiln')[0].status, 'waiting');
  assert.deepEqual(desk.waiting('loom'), []);
  assert.throws(() => desk.waiting('attic'), { code: 'unknown' });
  assert.deepEqual(calls, []);
});

test('join: without the option a full workshop is still refused', () => {
  const { desk } = setUp();
  desk.book('kiln', 'Ann', 5);
  assert.throws(() => desk.book('kiln', 'Bo', 2), { name: 'BookingError', code: 'full' });
  assert.throws(() => desk.book('kiln', 'Bo', 7), { code: 'full' });
  assert.deepEqual(state(desk), [['Ann'], [], 1]);
});

test('order: nobody overtakes a waiting party, also when there are free seats', () => {
  const { desk } = setUp();
  desk.book('kiln', 'Ann', 4);
  desk.book('kiln', 'Bo', 3, WAIT);
  assert.throws(() => desk.book('kiln', 'Cy', 1), { code: 'full' });
  assert.equal(desk.book('kiln', 'Cy', 1, WAIT).status, 'waiting');
  assert.deepEqual(state(desk), [['Ann'], ['Bo', 'Cy'], 2]);
  // Other workshops are not affected.
  assert.equal(desk.book('loom', 'Di', 1).status, 'confirmed');
});

test('order: a small party behind a big one keeps waiting', () => {
  const { desk, calls } = setUp();
  desk.book('kiln', 'Ann', 3);
  desk.book('kiln', 'Bo', 3);
  desk.book('kiln', 'Cy', 5, WAIT);
  desk.book('kiln', 'Di', 1, WAIT);
  desk.cancel('b1');
  assert.deepEqual(state(desk), [['Bo'], ['Cy', 'Di'], 3]);
  assert.deepEqual(calls, []);
  desk.cancel('b2');
  assert.deepEqual(state(desk), [['Cy', 'Di'], [], 0]);
});

test('move: a cancelled or smaller confirmed booking lets as many in as fit', () => {
  const { desk } = setUp();
  desk.book('kiln', 'Ann', 6);
  for (const [name, seats] of [['Bo', 2], ['Cy', 1], ['Di', 2], ['Ed', 1]]) desk.book('kiln', name, seats, WAIT);
  assert.equal(desk.resize('b1', 3).seats, 3);
  assert.deepEqual(state(desk), [['Ann', 'Bo', 'Cy'], ['Di', 'Ed'], 0]);
  assert.deepEqual(desk.cancel('b1').status, 'cancelled');
  assert.deepEqual(state(desk), [['Bo', 'Cy', 'Di', 'Ed'], [], 0]);
  // They are ordinary bookings now.
  assert.equal(desk.cancel('b2').status, 'cancelled');
  assert.equal(desk.freeSeats('kiln'), 2);
});

test('move: the line also moves when the first waiting party gives up', () => {
  const { desk } = setUp();
  desk.book('kiln', 'Ann', 4);
  desk.book('kiln', 'Bo', 5, WAIT);
  desk.book('kiln', 'Cy', 2, WAIT);
  const gone = desk.cancel('b2');
  assert.deepEqual([gone.name, gone.status], ['Bo', 'cancelled']);
  assert.deepEqual(state(desk), [['Ann', 'Cy'], [], 0]);
});

test('move: a waiting party can change its size, keeps its place and is confirmed when it fits', () => {
  const { desk } = setUp();
  desk.book('kiln', 'Ann', 4);
  desk.book('kiln', 'Bo', 3, WAIT);
  desk.book('kiln', 'Cy', 1, WAIT);
  const bigger = desk.resize('b2', 5);
  assert.deepEqual([bigger.seats, bigger.status], [5, 'waiting']);
  assert.deepEqual(state(desk), [['Ann'], ['Bo', 'Cy'], 2]);
  // Second in line: it fits, but it is not its turn.
  assert.equal(desk.resize('b3', 2).status, 'waiting');
  desk.resize('b3', 1);
  const smaller = desk.resize('b2', 1);
  assert.deepEqual([smaller.seats, smaller.status], [1, 'confirmed']);
  assert.deepEqual(state(desk), [['Ann', 'Bo', 'Cy'], [], 0]);
});

test('size: a party that is bigger than the workshop cannot wait', () => {
  const { desk } = setUp();
  desk.book('kiln', 'Ann', 4);
  assert.throws(() => desk.book('kiln', 'Bo', 7, WAIT), { name: 'BookingError', code: 'too-big' });
  assert.deepEqual(state(desk), [['Ann'], [], 2]);
  desk.book('kiln', 'Bo', 6, WAIT);
  assert.throws(() => desk.resize(desk.waiting('kiln')[0].id, 7), { code: 'too-big' });
  assert.equal(desk.waiting('kiln')[0].seats, 6);
  assert.throws(() => desk.book('kiln', 'Cy', 1.5, WAIT), { code: 'bad-seats' });
});

test('size: a confirmed party may grow into free seats while others wait', () => {
  const { desk } = setUp();
  desk.book('kiln', 'Ann', 3);
  desk.book('kiln', 'Bo', 4, WAIT);
  assert.equal(desk.resize('b1', 5).seats, 5);
  assert.throws(() => desk.resize('b1', 7), { code: 'full' });
  assert.deepEqual(state(desk), [['Ann'], ['Bo'], 1]);
});

test('told: onConfirmed hears of each party once, in order, when the desk is up to date', () => {
  const { desk, calls } = setUp();
  desk.book('kiln', 'Ann', 6);
  desk.book('kiln', 'Bo', 2, WAIT);
  desk.book('kiln', 'Cy', 3, WAIT);
  desk.book('kiln', 'Di', 4, WAIT);
  desk.cancel('b1');
  const both = { workshop: 'kiln', status: 'confirmed', free: 1, waiting: ['Di'] };
  assert.deepEqual(calls, [
    { id: 'b2', name: 'Bo', seats: 2, ...both },
    { id: 'b3', name: 'Cy', seats: 3, ...both },
  ]);
  desk.resize('b4', 1);
  assert.equal(calls.length, 3);
  assert.deepEqual([calls[2].name, calls[2].seats], ['Di', 1]);
});

test('told: a desk without onConfirmed works too', () => {
  const desk = new BookingDesk([{ id: 'kiln', title: 'Firing', seats: 1 }]);
  desk.book('kiln', 'Ann');
  desk.book('kiln', 'Bo', 1, WAIT);
  desk.cancel('b1');
  assert.deepEqual(state(desk), [['Bo'], [], 0]);
});

test('screen: the overview counts waiting parties', () => {
  const { desk } = setUp();
  desk.book('kiln', 'Ann', 5);
  assert.equal(overview(desk), 'Firing: 1 of 6 seats free\nWeaving: 2 of 2 seats free');
  desk.book('kiln', 'Bo', 3, WAIT);
  assert.equal(overview(desk).split('\n')[0], 'Firing: 1 of 6 seats free, 1 party waiting');
  desk.resize('b1', 6);
  desk.book('kiln', 'Cy', 2, WAIT);
  assert.equal(overview(desk), 'Firing: full, 2 parties waiting\nWeaving: 2 of 2 seats free');
});
