/** Exchange rates with a short memory, so that the till does not ask the bank for every receipt. */
export function createRates({ fetchRate, ttlMs, now = Date.now }) {
  const cache = new Map();
  /** The fetch that is under way, by currency. */
  const pending = new Map();

  function load(currency) {
    // The async wrapper turns a fetchRate that throws at once into a rejection.
    const request = (async () => fetchRate(currency))();
    pending.set(currency, request);
    // A request that is no longer the pending one was made before clear(): its answer is not kept.
    request.then(
      (rate) => {
        if (pending.get(currency) !== request) return;
        pending.delete(currency);
        cache.set(currency, { rate, expires: now() + ttlMs });
      },
      () => {
        if (pending.get(currency) === request) pending.delete(currency);
      },
    );
    return request;
  }

  return {
    async get(currency) {
      const hit = cache.get(currency);
      if (hit && now() < hit.expires) return hit.rate;
      return pending.get(currency) ?? load(currency);
    },
    /** After a correction at the bank: ask again. */
    clear() {
      cache.clear();
      pending.clear();
    },
  };
}
