import { BookingError } from './errors.js';

const refuse = (code, message) => {
  throw new BookingError(code, message);
};

const view = ({ id, workshop, name, seats }, status) => ({ id, workshop, name, seats, status });

const sum = (parties) => parties.reduce((total, p) => total + p.seats, 0);

/** One workshop: who is in, and who stands in line. */
class Room {
  constructor({ id, title, seats }) {
    Object.assign(this, { id, title, seats, inside: [], line: [] });
  }

  get free() {
    return this.seats - sum(this.inside);
  }

  /** Lets parties in from the front of the line and returns them. */
  admit() {
    const admitted = [];
    while (this.line.length && this.line[0].seats <= this.free) {
      const party = this.line.shift();
      this.inside.push(party);
      admitted.push(party);
    }
    return admitted;
  }
}

export class BookingDesk {
  #rooms;
  #lastId = 0;
  #tell;

  constructor(workshops, options = {}) {
    this.#rooms = workshops.map((w) => new Room(w));
    this.#tell = options.onConfirmed;
  }

  workshops() {
    return this.#rooms.map(({ id, title, seats }) => ({ id, title, seats }));
  }

  book(workshopId, name, seats = 1, options = {}) {
    const room = this.#room(workshopId);
    this.#checkSeats(seats);
    const fits = !room.line.length && seats <= room.free;
    if (!fits && !options.waitlist) refuse('full', `${workshopId} has not enough seats for ${seats} more`);
    if (!fits && seats > room.seats) refuse('too-big', `${seats} people do not fit into ${workshopId}`);
    const party = { id: `b${++this.#lastId}`, workshop: workshopId, name, seats };
    (fits ? room.inside : room.line).push(party);
    return view(party, fits ? 'confirmed' : 'waiting');
  }

  resize(bookingId, seats) {
    const { room, party } = this.#find(bookingId);
    this.#checkSeats(seats);
    if (room.line.includes(party)) {
      if (seats > room.seats) refuse('too-big', `${seats} people do not fit into ${room.id}`);
    } else if (seats - party.seats > room.free) refuse('full', `${room.id} has not enough seats for ${seats}`);
    party.seats = seats;
    this.#move(room);
    return view(party, room.inside.includes(party) ? 'confirmed' : 'waiting');
  }

  cancel(bookingId) {
    const { room, party } = this.#find(bookingId);
    room.inside = room.inside.filter((p) => p !== party);
    room.line = room.line.filter((p) => p !== party);
    this.#move(room);
    return view(party, 'cancelled');
  }

  freeSeats(workshopId) {
    return this.#room(workshopId).free;
  }

  bookings(workshopId) {
    return this.#room(workshopId).inside.map((p) => view(p, 'confirmed'));
  }

  waiting(workshopId) {
    return this.#room(workshopId).line.map((p) => view(p, 'waiting'));
  }

  #move(room) {
    for (const party of room.admit()) this.#tell?.(view(party, 'confirmed'));
  }

  #checkSeats(seats) {
    if (!Number.isInteger(seats) || seats < 1) refuse('bad-seats', `not a number of seats: ${seats}`);
  }

  #room(id) {
    return this.#rooms.find((r) => r.id === id) ?? refuse('unknown', `no workshop ${id}`);
  }

  #find(id) {
    for (const room of this.#rooms)
      for (const party of [...room.inside, ...room.line]) if (party.id === id) return { room, party };
    return refuse('unknown', `no booking ${id}`);
  }
}
