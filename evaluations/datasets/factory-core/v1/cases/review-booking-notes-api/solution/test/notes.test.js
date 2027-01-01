import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../src/api.js';
import { Bookings } from '../src/bookings.js';

let api, call;
beforeEach(() => {
  const bookings = new Bookings();
  bookings.add({ room: 'Oak', startsAt: '2026-05-04T09:00:00Z', ownerId: 'ana', guestIds: ['ben', 'eli'] });
  bookings.add({ room: 'Elm', startsAt: '2026-05-05T09:00:00Z', ownerId: 'cho', guestIds: ['ben'] });
  api = createApi({ bookings });
  call = (userId, method, path, text) => api({ method, path, userId, body: text === undefined ? undefined : { text } });
  call('ben', 'POST', '/bookings/1/notes', 'I bring the projector');
  call('ana', 'POST', '/bookings/1/notes', 'Coffee is ordered');
});

const texts = (path = '/bookings/1/notes', userId = 'ana') => call(userId, 'GET', path).body.map((n) => n.text);

test('lists notes, oldest first, for everybody who takes part', () => {
  assert.deepEqual(call('eli', 'GET', '/bookings/1/notes'), {
    status: 200,
    body: [
      { id: 1, authorId: 'ben', text: 'I bring the projector' },
      { id: 2, authorId: 'ana', text: 'Coffee is ordered' },
    ],
  });
  assert.deepEqual(texts('/bookings/2/notes', 'ben'), []);
});

test('adds a note', () => {
  const answer = call('eli', 'POST', '/bookings/1/notes', '  Running late ');
  assert.deepEqual(answer, { status: 201, body: { id: 3, authorId: 'eli', text: 'Running late' } });
});

test('refuses a text that is empty, too long or missing', () => {
  for (const text of ['', '   ', 'x'.repeat(501), 7, undefined]) {
    assert.equal(call('ana', 'POST', '/bookings/1/notes', text).status, 400);
    assert.equal(call('ana', 'PATCH', '/bookings/1/notes/2', text).status, 400);
  }
  assert.equal(call('ana', 'POST', '/bookings/1/notes', 'x'.repeat(500)).status, 201);
});

test('lets only the author change a note', () => {
  assert.equal(call('ana', 'PATCH', '/bookings/1/notes/1', 'No projector').status, 403);
  assert.deepEqual(call('ben', 'PATCH', '/bookings/1/notes/1', 'No projector').body.text, 'No projector');
  assert.deepEqual(texts(), ['No projector', 'Coffee is ordered']);
});

test('lets the author and the owner of the booking delete a note', () => {
  assert.equal(call('eli', 'DELETE', '/bookings/1/notes/1').status, 403);
  assert.deepEqual(call('ana', 'DELETE', '/bookings/1/notes/1'), { status: 204 });
  assert.equal(call('ben', 'DELETE', '/bookings/1/notes/2').status, 403);
  assert.equal(call('ana', 'DELETE', '/bookings/1/notes/2').status, 204);
  assert.deepEqual(texts(), []);
});

test('has no notes for people who do not take part', () => {
  assert.equal(call('cho', 'GET', '/bookings/1/notes').status, 404);
  assert.equal(call('cho', 'POST', '/bookings/1/notes', 'Hello').status, 404);
  assert.equal(call('cho', 'PATCH', '/bookings/1/notes/1', 'Hello').status, 404);
  assert.equal(call('cho', 'DELETE', '/bookings/1/notes/1').status, 404);
  assert.equal(texts().length, 2);
});

test('answers 404 for a note that does not exist and 405 for other methods', () => {
  assert.equal(call('ana', 'PATCH', '/bookings/1/notes/9', 'Hello').status, 404);
  assert.equal(call('ana', 'DELETE', '/bookings/1/notes/9').status, 404);
  assert.equal(call('ben', 'PATCH', '/bookings/2/notes/1', 'Hello').status, 404);
  assert.equal(call('ana', 'PUT', '/bookings/1/notes', 'Hello').status, 405);
});

test('finds a note only below its own booking', () => {
  for (const userId of ['cho', 'ben']) {
    assert.equal(call(userId, 'PATCH', '/bookings/2/notes/1', 'Hello').status, 404);
    assert.equal(call(userId, 'DELETE', '/bookings/2/notes/1').status, 404);
  }
  assert.deepEqual(texts(), ['I bring the projector', 'Coffee is ordered']);
});
