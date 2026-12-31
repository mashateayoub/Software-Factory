import { BookingError } from './errors.js';

const checkSeats = (seats) => {
  if (!Number.isInteger(seats) || seats < 1) throw new BookingError('bad-seats', `not a number of seats: ${seats}`);
};

export class BookingDesk {
  #workshops = new Map();
  #bookings = new Map();
  #lastId = 0;

  /** @param {{id: string, title: string, seats: number}[]} workshops */
  constructor(workshops) {
    for (const workshop of workshops) this.#workshops.set(workshop.id, { ...workshop });
  }

  workshops() {
    return [...this.#workshops.values()].map((w) => ({ ...w }));
  }

  book(workshopId, name, seats = 1) {
    this.#workshop(workshopId);
    checkSeats(seats);
    this.#checkFree(workshopId, seats);
    const booking = { id: `b${++this.#lastId}`, workshop: workshopId, name, seats, status: 'confirmed' };
    this.#bookings.set(booking.id, booking);
    return { ...booking };
  }

  resize(bookingId, seats) {
    const booking = this.#booking(bookingId);
    checkSeats(seats);
    this.#checkFree(booking.workshop, seats - booking.seats);
    booking.seats = seats;
    return { ...booking };
  }

  cancel(bookingId) {
    const booking = this.#booking(bookingId);
    this.#bookings.delete(bookingId);
    return { ...booking, status: 'cancelled' };
  }

  freeSeats(workshopId) {
    const taken = this.bookings(workshopId).reduce((sum, b) => sum + b.seats, 0);
    return this.#workshop(workshopId).seats - taken;
  }

  bookings(workshopId) {
    this.#workshop(workshopId);
    return [...this.#bookings.values()].filter((b) => b.workshop === workshopId).map((b) => ({ ...b }));
  }

  #checkFree(workshopId, seats) {
    const free = this.freeSeats(workshopId);
    if (seats > free) throw new BookingError('full', `${workshopId} has ${free} free seats, ${seats} are needed`);
  }

  #workshop(id) {
    const workshop = this.#workshops.get(id);
    if (!workshop) throw new BookingError('unknown', `no workshop ${id}`);
    return workshop;
  }

  #booking(id) {
    const booking = this.#bookings.get(id);
    if (!booking) throw new BookingError('unknown', `no booking ${id}`);
    return booking;
  }
}
