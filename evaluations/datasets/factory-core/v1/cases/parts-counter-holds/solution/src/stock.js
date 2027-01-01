export class StockError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StockError';
    this.code = code;
  }
}

const MINUTE = 60_000;

const checkQuantity = (quantity) => {
  if (!Number.isInteger(quantity) || quantity < 1)
    throw new StockError('bad-quantity', `not a quantity: ${quantity}`);
};

export class Stock {
  #log;
  #now;
  #onHand = new Map();
  /** Part -> order -> { quantity, until }. Holds that are over may still be in here. */
  #holds = new Map();

  constructor(log, { now = Date.now } = {}) {
    this.#log = log;
    this.#now = now;
    for (const event of log.read()) this.#apply(event);
  }

  receive(part, quantity) {
    checkQuantity(quantity);
    this.#record({ type: 'received', part, quantity });
  }

  ship(order, part, quantity) {
    checkQuantity(quantity);
    this.#checkAvailable(order, part, quantity);
    this.#record({ type: 'shipped', order, part, quantity });
  }

  /** Keeps parts for an order for some minutes. Replaces the hold the order already has on this part. */
  hold(order, part, quantity, minutes = 30) {
    checkQuantity(quantity);
    this.#checkAvailable(order, part, quantity);
    // The log has the end and not the length, so that a restart does not make a hold longer.
    const until = this.#now() + minutes * MINUTE;
    this.#record({ type: 'held', order, part, quantity, until });
    return { order, part, quantity, until };
  }

  /** Ends a hold early. Says whether there was one. */
  release(order, part) {
    if (!this.#heldFor(order, part)) return false;
    this.#record({ type: 'released', order, part });
    return true;
  }

  /** The holds on a part that are not over, the one that ends first at the start. */
  holds(part) {
    const now = this.#now();
    return [...(this.#holds.get(part) ?? [])]
      .filter(([, hold]) => now < hold.until)
      .map(([order, { quantity, until }]) => ({ order, part, quantity, until }))
      .sort((a, b) => a.until - b.until);
  }

  onHand(part) {
    return this.#onHand.get(part) ?? 0;
  }

  available(part) {
    return this.onHand(part) - this.holds(part).reduce((sum, hold) => sum + hold.quantity, 0);
  }

  parts() {
    return [...this.#onHand.keys()].sort();
  }

  #heldFor(order, part) {
    return this.holds(part).find((hold) => hold.order === order)?.quantity ?? 0;
  }

  /** What an order may take: what is available to everybody and what is held for it. */
  #checkAvailable(order, part, quantity) {
    const available = this.available(part) + this.#heldFor(order, part);
    if (quantity > available) throw new StockError('short', `${part}: ${available} available, ${quantity} needed`);
  }

  #record(change) {
    const event = { ...change, at: this.#now() };
    this.#log.append(event);
    this.#apply(event);
  }

  #apply(event) {
    const { type, order, part, quantity } = event;
    if (!this.#holds.has(part)) this.#holds.set(part, new Map());
    const holds = this.#holds.get(part);
    if (type === 'received') this.#onHand.set(part, this.onHand(part) + quantity);
    else if (type === 'shipped') {
      this.#onHand.set(part, this.onHand(part) - quantity);
      const hold = holds.get(order);
      if (hold && hold.quantity > quantity) holds.set(order, { ...hold, quantity: hold.quantity - quantity });
      else holds.delete(order);
    } else if (type === 'held') holds.set(order, { quantity, until: event.until });
    else if (type === 'released') holds.delete(order);
    else throw new Error(`the log has an event of an unknown type: ${type}`);
  }
}
