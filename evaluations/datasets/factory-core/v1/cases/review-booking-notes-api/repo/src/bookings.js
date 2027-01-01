export class Bookings {
  #all = new Map();
  #lastId = 0;

  add({ room, startsAt, ownerId, guestIds = [] }) {
    const booking = { id: ++this.#lastId, room, startsAt, ownerId, guestIds: [...guestIds] };
    this.#all.set(booking.id, booking);
    return booking;
  }

  get(id) {
    return this.#all.get(id) ?? null;
  }

  listFor(userId) {
    return [...this.#all.values()].filter((booking) => takesPart(booking, userId));
  }
}

export const takesPart = (booking, userId) => booking.ownerId === userId || booking.guestIds.includes(userId);
