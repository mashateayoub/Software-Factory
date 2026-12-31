/** Answers questions about the stock from the list of everything that happened. Nothing here is stored. */

export const onHand = (events, part) =>
  events
    .filter((e) => e.part === part)
    .reduce((n, e) => n + (e.type === 'received' ? e.quantity : e.type === 'shipped' ? -e.quantity : 0), 0);

/** The holds on a part at a moment. A `hold` event says what an order has from then on; 0 is nothing. */
export function holdsAt(events, part, time) {
  let holds = [];
  for (const e of events.filter((x) => x.part === part && x.type === 'hold')) {
    holds = holds.filter((h) => h.order !== e.order);
    if (e.quantity) holds.push({ order: e.order, part, quantity: e.quantity, until: e.until });
  }
  return holds.filter((h) => h.until > time).sort((a, b) => a.until - b.until);
}

export const partsOf = (events) => [...new Set(events.filter((e) => e.type === 'received').map((e) => e.part))].sort();
