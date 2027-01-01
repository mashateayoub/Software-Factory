/** Subtract picks from the batches. Empty batches disappear. */
export function take(batches, picks) {
  const taken = new Map(picks.map((p) => [p.id, p.quantity]));
  return batches
    .map((b) => {
      const quantity = b.quantity - (taken.get(b.id) ?? 0);
      if (quantity < 0) throw new RangeError(`batch ${b.id} has only ${b.quantity}`);
      return { ...b, quantity };
    })
    .filter((b) => b.quantity > 0);
}
