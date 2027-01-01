import { badRequest, created, notAllowed, notFound, ok } from './answers.js';
import { takesPart } from './bookings.js';
import { noteRequests } from './note-requests.js';
import { Notes } from './notes.js';

const isText = (value) => typeof value === 'string' && value.trim() !== '';

export function createApi({ bookings, notes = new Notes() }) {
  const collection = {
    GET: ({ userId }) => ok(bookings.listFor(userId)),
    POST: ({ userId, body }) => {
      const { room, startsAt, guestIds = [] } = body ?? {};
      if (!isText(room)) return badRequest('room is missing');
      if (!isText(startsAt) || Number.isNaN(Date.parse(startsAt))) return badRequest('startsAt is not a time');
      if (!Array.isArray(guestIds) || !guestIds.every(isText)) return badRequest('guestIds is not a list of people');
      return created(bookings.add({ room, startsAt, guestIds, ownerId: userId }));
    },
  };

  const single = {
    GET: ({ booking }) => ok(booking),
  };

  const onNotes = noteRequests(notes);

  return function api({ method, path, userId, body }) {
    if (path === '/bookings') {
      const answer = collection[method];
      return answer ? answer({ userId, body }) : notAllowed();
    }

    const match = /^\/bookings\/(\d{1,15})(\/notes(?:\/(\d{1,15}))?)?$/.exec(path);
    if (!match) return notFound();
    const [, bookingId, below, noteId] = match;
    const booking = bookings.get(Number(bookingId));
    if (!booking || !takesPart(booking, userId)) return notFound();

    const answers = !below ? single : noteId === undefined ? onNotes.collection : onNotes.single;
    const answer = answers[method];
    return answer ? answer({ booking, noteId: Number(noteId), userId, body }) : notAllowed();
  };
}
