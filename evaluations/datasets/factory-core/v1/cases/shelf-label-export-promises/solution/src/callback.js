/**
 * Runs `check`, then `work`. Without a callback the result is a promise, also when `check` throws.
 * With one (the old way) `check` throws at once and the callback gets the outcome. It runs in a tick of its own, so what
 * it throws is an uncaught exception and not a second outcome.
 */
export function promiseOrCallback(callback, check, work) {
  if (callback === undefined) {
    return (async () => {
      check();
      return work();
    })();
  }
  check();
  if (typeof callback !== 'function') throw new TypeError('callback must be a function');
  work().then(
    (result) => process.nextTick(callback, null, result),
    (err) => process.nextTick(callback, err),
  );
}
