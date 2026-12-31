// Another version that follows the README: no sorting of batches, no shared code with the present one.
export function allocate(batches, order) {
  const wanted = order.quantity;
  if (typeof wanted !== 'number' || wanted < 1 || wanted % 1 !== 0 || wanted === Infinity)
    throw new RangeError('quantity must be a whole number above 0');

  const open = batches.map((batch, place) => ({ batch, place })).filter(({ batch }) => {
    if (batch.product !== order.product || batch.blocked === true || batch.quantity < 1) return false;
    return batch.expires == null || Date.parse(batch.expires) > Date.parse(order.shipOn);
  });
  const key = ({ batch, place }) => [batch.expires == null ? Infinity : Date.parse(batch.expires), batch.quantity, place];
  const before = (a, b) => {
    const [x, y] = [key(a), key(b)];
    const i = x.findIndex((v, n) => v !== y[n]);
    return x[i] < y[i];
  };

  const stock = open.reduce((n, { batch }) => n + batch.quantity, 0);
  if (stock < wanted) return { missing: wanted - stock, picks: [], ok: false };
  const picks = [];
  for (let left = wanted; left > 0; ) {
    const next = open.reduce((best, x) => (before(x, best) ? x : best));
    open.splice(open.indexOf(next), 1);
    picks.push({ quantity: Math.min(left, next.batch.quantity), id: next.batch.id });
    left -= picks.at(-1).quantity;
  }
  return { missing: 0, picks, ok: true };
}
