/** `code` is 'invalid' (with `field`) or 'conflict'. */
export class CalendarError extends Error {
  constructor(code, message, field) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function checkMinute(field, value) {
  const ok = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value);
  if (!ok || new Date(`${value}Z`).toJSON()?.slice(0, 16) !== value)
    throw new CalendarError('invalid', `${field} must be a time like 2026-06-01T09:00`, field);
}

export class Calendar {
  #rooms;
  #bookings = new Map();
  #count = 0;

  constructor({ rooms }) {
    this.#rooms = new Set(rooms);
  }

  /** Makes a booking and returns it: { id, room, from, to, title }. */
  book({ room, from, to, title }) {
    if (!this.#rooms.has(room)) throw new CalendarError('invalid', 'room must be one of our rooms', 'room');
    checkMinute('from', from);
    checkMinute('to', to);
    if (from >= to) throw new CalendarError('invalid', 'from must be before to', 'to');
    if (typeof title !== 'string' || !title.trim()) throw new CalendarError('invalid', 'title is needed', 'title');
    for (const b of this.#bookings.values())
      if (b.room === room && b.from < to && from < b.to)
        throw new CalendarError('conflict', `${room} is taken from ${b.from} to ${b.to}`);
    const id = `bk-${String(++this.#count).padStart(6, '0')}`;
    const booking = Object.freeze({ id, room, from, to, title: title.trim() });
    this.#bookings.set(id, booking);
    return booking;
  }

  /** undefined when there is none. */
  get(id) {
    return this.#bookings.get(id);
  }

  /** Whether there was one to cancel. */
  cancel(id) {
    return this.#bookings.delete(id);
  }

  /** All bookings, by start and then by id. */
  all() {
    return [...this.#bookings.values()].sort((a, b) => compare(a.from, b.from) || compare(a.id, b.id));
  }
}
