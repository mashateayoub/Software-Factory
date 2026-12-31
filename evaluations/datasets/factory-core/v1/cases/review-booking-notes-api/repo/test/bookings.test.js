import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../src/api.js';
import { Bookings } from '../src/bookings.js';

let api;
beforeEach(() => {
  const bookings = new Bookings();
  bookings.add({ room: 'Oak', startsAt: '2026-05-04T09:00:00Z', ownerId: 'ana', guestIds: ['ben'] });
  bookings.add({ room: 'Elm', startsAt: '2026-05-05T09:00:00Z', ownerId: 'cho' });
  api = createApi({ bookings });
});

test('lists the bookings a person takes part in', () => {
  const rooms = (userId) => api({ method: 'GET', path: '/bookings', userId }).body.map((b) => b.room);
  assert.deepEqual(rooms('ana'), ['Oak']);
  assert.deepEqual(rooms('ben'), ['Oak']);
  assert.deepEqual(rooms('cho'), ['Elm']);
  assert.deepEqual(rooms('dee'), []);
});

test('adds a booking for the person who asks', () => {
  const body = { room: 'Ash', startsAt: '2026-06-01T13:00:00Z', guestIds: ['ana'] };
  const answer = api({ method: 'POST', path: '/bookings', userId: 'dee', body });
  assert.equal(answer.status, 201);
  assert.deepEqual(answer.body, { id: 3, ownerId: 'dee', ...body });
});

test('refuses a booking without a room or a time', () => {
  for (const body of [undefined, {}, { room: 'Ash' }, { room: 'Ash', startsAt: 'soon' }])
    assert.equal(api({ method: 'POST', path: '/bookings', userId: 'dee', body }).status, 400);
});

test('shows a booking only to those who take part', () => {
  const status = (userId) => api({ method: 'GET', path: '/bookings/1', userId }).status;
  assert.deepEqual(['ana', 'ben', 'cho'].map(status), [200, 200, 404]);
  assert.equal(api({ method: 'GET', path: '/bookings/99', userId: 'ana' }).status, 404);
});

test('refuses other methods', () => {
  assert.equal(api({ method: 'PUT', path: '/bookings/1', userId: 'ana' }).status, 405);
});
