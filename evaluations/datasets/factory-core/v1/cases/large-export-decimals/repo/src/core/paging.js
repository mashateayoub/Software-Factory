export function page(rows, { limit = 50, after } = {}) {
  const start = after ? rows.findIndex((r) => r.id === after) + 1 : 0;
  const items = rows.slice(start, start + Math.min(limit, 200));
  return { items, next: start + items.length < rows.length ? items.at(-1).id : null };
}
