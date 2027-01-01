import { holdsAt, onHand, partsOf } from './history.js';

export class StockError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StockError';
    this.code = code;
  }
}

const TYPES = ['received', 'shipped', 'hold'];

const checkQuantity = (quantity) => {
  if (!Number.isInteger(quantity) || quantity < 1)
    throw new StockError('bad-quantity', `not a quantity: ${quantity}`);
};

export class Stock {
  #log;
  #now;
  #events;

  constructor(log, { now = Date.now } = {}) {
    this.#log = log;
    this.#now = now;
    this.#events = log.read();
    const unknown = this.#events.find((e) => !TYPES.includes(e.type));
    if (unknown) throw new Error(`the log has an event of an unknown type: ${unknown.type}`);
  }

  receive(part, quantity) {
    checkQuantity(quantity);
    this.#add({ type: 'received', part, quantity });
  }

  ship(order, part, quantity) {
    const own = this.#take(order, part, quantity);
    this.#add({ type: 'shipped', order, part, quantity });
    if (own) this.#add({ type: 'hold', order, part, quantity: Math.max(0, own.quantity - quantity), until: own.until });
  }

  hold(order, part, quantity, minutes = 30) {
    this.#take(order, part, quantity);
    const until = this.#now() + minutes * 60_000;
    this.#add({ type: 'hold', order, part, quantity, until });
    return { order, part, quantity, until };
  }

  release(order, part) {
    if (this.#own(order, part)) this.#add({ type: 'hold', order, part, quantity: 0 });
  }

  holds(part) {
    return holdsAt(this.#events, part, this.#now());
  }

  onHand(part) {
    return onHand(this.#events, part);
  }

  available(part) {
    return this.holds(part).reduce((left, h) => left - h.quantity, this.onHand(part));
  }

  parts() {
    return partsOf(this.#events);
  }

  #own(order, part) {
    return this.holds(part).find((h) => h.order === order);
  }

  /** Refuses what an order cannot have, and returns the hold it has now. */
  #take(order, part, quantity) {
    checkQuantity(quantity);
    const own = this.#own(order, part);
    const most = this.available(part) + (own?.quantity ?? 0);
    if (quantity > most) throw new StockError('short', `${part}: ${most} available, ${quantity} needed`);
    return own;
  }

  #add(change) {
    const event = { ...change, at: this.#now() };
    this.#log.append(event);
    this.#events.push(event);
  }
}
