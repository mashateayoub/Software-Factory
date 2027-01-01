import { badRequest, created, forbidden, noContent, notFound, ok } from './answers.js';

const MAX_LENGTH = 500;

const view = ({ id, authorId, text }) => ({ id, authorId, text });

/** The text of a note without spaces around it, or null when it cannot be used. */
function textOf(body) {
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  return text !== '' && text.length <= MAX_LENGTH ? text : null;
}

/** Requests below /bookings/:id/notes. The person is known to take part in the booking. */
export function noteRequests(notes) {
  const wrongText = () => badRequest(`text must have 1 to ${MAX_LENGTH} characters`);

  return {
    collection: {
      GET: ({ booking }) => ok(notes.listFor(booking.id).map(view)),
      POST: ({ booking, userId, body }) => {
        const text = textOf(body);
        if (text === null) return wrongText();
        return created(view(notes.add({ bookingId: booking.id, authorId: userId, text })));
      },
    },
    single: {
      PATCH: ({ booking, noteId, userId, body }) => {
        const note = notes.listFor(booking.id).find(({ id }) => id === noteId);
        if (!note) return notFound();
        if (note.authorId !== userId) return forbidden('only the author can change a note');
        const text = textOf(body);
        if (text === null) return wrongText();
        return ok(view(notes.setText(note.id, text)));
      },
      DELETE: ({ booking, noteId, userId }) => {
        const note = notes.listFor(booking.id).find(({ id }) => id === noteId);
        if (!note) return notFound();
        if (note.authorId !== userId && booking.ownerId !== userId)
          return forbidden('only the author or the owner of the booking can delete a note');
        notes.remove(note.id);
        return noContent();
      },
    },
  };
}
