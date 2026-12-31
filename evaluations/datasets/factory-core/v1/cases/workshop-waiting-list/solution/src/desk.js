import { BookingError } from './errors.js';

const checkSeats = (seats) => {
  if (!Number.isInteger(seats) || seats < 1) throw new BookingError('bad-seats', `not a number of seats: ${seats}`);
};

export class BookingDesk {
  #workshops = new Map();
  #bookings = new Map();
  #lastId = 0;
  #onConfirmed;

  /**
   * @param {{id: string, title: string, seats: number}[]} workshops
   * @param {{onConfirmed?: (booking: object) => void}} options called for each party that got off a waiting list
   */
  constructor(workshops, { onConfirmed = () => {} } = {}) {
    this.#onConfirmed = onConfirmed;
    for (const workshop of workshops) this.#workshops.set(workshop.id, { ...workshop });
  }

  workshops() {
    return [...this.#workshops.values()].map((w) => ({ ...w }));
  }

  book(workshopId, name, seats = 1, { waitlist = false } = {}) {
    this.#workshop(workshopId);
    checkSeats(seats);
    const queue = this.waiting(workshopId).length;
    // Nobody overtakes a party that waits, also not with seats that are free but too few for that party.
    const mustWait = queue > 0 || seats > this.freeSeats(workshopId);
    if (mustWait && !waitlist)
      throw new BookingError('full', `${workshopId} has no ${seats} free seats, ${queue} parties are waiting`);
    if (mustWait) this.#checkCanFit(workshopId, seats);
    const status = mustWait ? 'waiting' : 'confirmed';
    const booking = { id: `b${++this.#lastId}`, workshop: workshopId, name, seats, status };
    this.#bookings.set(booking.id, booking);
    return { ...booking };
  }

  resize(bookingId, seats) {
    const booking = this.#booking(bookingId);
    checkSeats(seats);
    if (booking.status === 'waiting') this.#checkCanFit(booking.workshop, seats);
    else this.#checkFree(booking.workshop, seats - booking.seats);
    booking.seats = seats;
    this.#confirmWaiting(booking.workshop);
    return { ...booking };
  }

  cancel(bookingId) {
    const booking = this.#booking(bookingId);
    this.#bookings.delete(bookingId);
    this.#confirmWaiting(booking.workshop);
    return { ...booking, status: 'cancelled' };
  }

  freeSeats(workshopId) {
    const taken = this.bookings(workshopId).reduce((sum, b) => sum + b.seats, 0);
    return this.#workshop(workshopId).seats - taken;
  }

  bookings(workshopId) {
    return this.#list(workshopId, 'confirmed').map((b) => ({ ...b }));
  }

  /** Who waits for seats, the first in line first. */
  waiting(workshopId) {
    return this.#list(workshopId, 'waiting').map((b) => ({ ...b }));
  }

  #list(workshopId, status) {
    this.#workshop(workshopId);
    return [...this.#bookings.values()].filter((b) => b.workshop === workshopId && b.status === status);
  }

  /** Confirms from the front of the line, until a party does not fit. */
  #confirmWaiting(workshopId) {
    const confirmed = [];
    for (const booking of this.#list(workshopId, 'waiting')) {
      if (booking.seats > this.freeSeats(workshopId)) break;
      booking.status = 'confirmed';
      confirmed.push(booking);
    }
    for (const booking of confirmed) this.#onConfirmed({ ...booking });
  }

  #checkCanFit(workshopId, seats) {
    const all = this.#workshop(workshopId).seats;
    if (seats > all) throw new BookingError('too-big', `${workshopId} has only ${all} seats`);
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
