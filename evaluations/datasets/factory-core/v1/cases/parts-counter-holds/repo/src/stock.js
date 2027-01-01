export class StockError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StockError';
    this.code = code;
  }
}

const checkQuantity = (quantity) => {
  if (!Number.isInteger(quantity) || quantity < 1)
    throw new StockError('bad-quantity', `not a quantity: ${quantity}`);
};

export class Stock {
  #log;
  #now;
  #onHand = new Map();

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
    const available = this.available(part);
    if (quantity > available) throw new StockError('short', `${part}: ${available} available, ${quantity} needed`);
    this.#record({ type: 'shipped', order, part, quantity });
  }

  onHand(part) {
    return this.#onHand.get(part) ?? 0;
  }

  available(part) {
    return this.onHand(part);
  }

  parts() {
    return [...this.#onHand.keys()].sort();
  }

  #record(change) {
    const event = { ...change, at: this.#now() };
    this.#log.append(event);
    this.#apply(event);
  }

  #apply(event) {
    const { type, part, quantity } = event;
    if (type === 'received') this.#onHand.set(part, this.onHand(part) + quantity);
    else if (type === 'shipped') this.#onHand.set(part, this.onHand(part) - quantity);
    else throw new Error(`the log has an event of an unknown type: ${type}`);
  }
}
