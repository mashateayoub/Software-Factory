/** Notes on bookings, in the order in which they were written. */
export class Notes {
  #all = new Map();
  #lastId = 0;

  add({ bookingId, authorId, text }) {
    const note = { id: ++this.#lastId, bookingId, authorId, text };
    this.#all.set(note.id, note);
    return { ...note };
  }

  get(id) {
    const note = this.#all.get(id);
    return note ? { ...note } : null;
  }

  listFor(bookingId) {
    return [...this.#all.values()].filter((note) => note.bookingId === bookingId).map((note) => ({ ...note }));
  }

  setText(id, text) {
    const note = this.#all.get(id);
    note.text = text;
    return { ...note };
  }

  remove(id) {
    this.#all.delete(id);
  }
}
