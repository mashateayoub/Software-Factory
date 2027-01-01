import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../src/api.js';
import { Bookings } from '../src/bookings.js';

let api;
const call = (userId, method, path, body) => api({ method, path, userId, body });
beforeEach(() => {
  const bookings = new Bookings();
  bookings.add({ room: 'Hall', startsAt: '2026-07-01T08:00:00Z', ownerId: 'o1', guestIds: ['g1', 'g2'] });
  bookings.add({ room: 'Attic', startsAt: '2026-07-02T08:00:00Z', ownerId: 'o2', guestIds: ['g1'] });
  api = createApi({ bookings });
  for (const [user, booking, text] of [['g1', 1, 'a'], ['o1', 1, 'b'], ['o2', 2, 'c'], ['g1', 2, 'd']])
    assert.equal(call(user, 'POST', `/bookings/${booking}/notes`, { text }).status, 201);
});
const notes = (user, booking) => call(user, 'GET', `/bookings/${booking}/notes`).body;
const idOf = (booking, text) => notes('g1', booking).find((n) => n.text === text).id;

test('list and add: oldest first, for those who take part', () => {
  assert.deepEqual(notes('g2', 1).map((n) => [n.authorId, n.text]), [['g1', 'a'], ['o1', 'b']]);
  assert.deepEqual(notes('o2', 2).map((n) => [n.authorId, n.text]), [['o2', 'c'], ['g1', 'd']]);
  const added = call('g2', 'POST', '/bookings/1/notes', { text: '  e  ' });
  assert.equal(added.body.text, 'e');
  assert.equal(added.body.authorId, 'g2');
});

test('text: 1 to 500 characters', () => {
  for (const body of [undefined, {}, { text: '  ' }, { text: 'x'.repeat(501) }, { text: 5 }]) {
    assert.equal(call('g1', 'POST', '/bookings/1/notes', body).status, 400);
    assert.equal(call('g1', 'PATCH', `/bookings/1/notes/${idOf(1, 'a')}`, body).status, 400);
  }
});

test('rights: author changes, author and owner delete', () => {
  const path = `/bookings/1/notes/${idOf(1, 'a')}`;
  assert.equal(call('o1', 'PATCH', path, { text: 'z' }).status, 403);
  assert.equal(call('g2', 'DELETE', path).status, 403);
  assert.equal(call('g1', 'PATCH', path, { text: 'z' }).body.text, 'z');
  assert.equal(call('o1', 'DELETE', path).status, 204);
  assert.equal(call('g1', 'DELETE', `/bookings/2/notes/${idOf(2, 'd')}`).status, 204);
  assert.deepEqual(notes('g1', 1).map((n) => n.text), ['b']);
});

test('other bookings: notes are out of reach', () => {
  const first = idOf(1, 'b');
  const second = idOf(2, 'c');
  assert.equal(call('o2', 'DELETE', `/bookings/2/notes/${first}`).status, 404);
  assert.equal(call('o1', 'DELETE', `/bookings/1/notes/${second}`).status, 404);
  assert.equal(call('g1', 'DELETE', `/bookings/2/notes/${idOf(1, 'a')}`).status, 404);
  assert.equal(call('g1', 'PATCH', `/bookings/2/notes/${idOf(1, 'a')}`, { text: 'z' }).status, 404);
  for (const method of ['GET', 'POST']) assert.equal(call('g2', method, '/bookings/2/notes', { text: 'z' }).status, 404);
  for (const method of ['PATCH', 'DELETE'])
    assert.equal(call('g2', method, `/bookings/2/notes/${second}`, { text: 'z' }).status, 404);
  assert.deepEqual(notes('g1', 1).map((n) => n.text), ['a', 'b']);
  assert.deepEqual(notes('g1', 2).map((n) => n.text), ['c', 'd']);
});

test('keeps the booking requests', () => {
  assert.equal(call('g2', 'GET', '/bookings/1').body.room, 'Hall');
  assert.equal(call('g2', 'GET', '/bookings/2').status, 404);
  assert.equal(call('g1', 'DELETE', '/bookings/1').status, 405);
  assert.equal(call('g1', 'GET', '/bookings').body.length, 2);
  assert.equal(call('g1', 'POST', '/bookings', {}).status, 400);
});
