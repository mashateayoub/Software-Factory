const NEVER = '9999-12-31';

function byUse(a, b) {
  const expiresA = a.expires ?? NEVER;
  const expiresB = b.expires ?? NEVER;
  if (expiresA !== expiresB) return expiresA < expiresB ? -1 : 1;
  return a.quantity - b.quantity;
}

/** Propose from which batches an order is packed. The rules are in the README. */
export function allocate(batches, { product, quantity, shipOn }) {
  if (!Number.isInteger(quantity) || quantity <= 0) throw new RangeError(`not a quantity: ${quantity}`);

  const usable = batches
    .filter((b) => b.product === product && !b.blocked && b.quantity > 0)
    .filter((b) => b.expires === null || b.expires > shipOn)
    .sort(byUse);

  const picks = [];
  let missing = quantity;
  for (const batch of usable) {
    if (missing === 0) break;
    const used = Math.min(batch.quantity, missing);
    picks.push({ id: batch.id, quantity: used });
    missing -= used;
  }
  return missing > 0 ? { ok: false, picks: [], missing } : { ok: true, picks, missing: 0 };
}
