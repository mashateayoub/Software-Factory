/** Exchange rates with a short memory, so that the till does not ask the bank for every receipt. */
export function createRates({ fetchRate, ttlMs, now = Date.now }) {
  const cache = new Map();

  return {
    async get(currency) {
      const hit = cache.get(currency);
      if (hit && now() < hit.expires) return hit.rate;
      const rate = await fetchRate(currency);
      cache.set(currency, { rate, expires: now() + ttlMs });
      return rate;
    },
    /** After a correction at the bank: ask again. */
    clear() {
      cache.clear();
    },
  };
}
