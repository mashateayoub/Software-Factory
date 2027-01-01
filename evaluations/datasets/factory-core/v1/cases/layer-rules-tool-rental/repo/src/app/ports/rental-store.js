/**
 * @typedef {object} RentalStore
 * @property {(code: string) => object | undefined} tool
 * @property {(id: string) => object | undefined} customer
 * @property {() => object[]} rentals
 * @property {(rental: object) => void} save
 */

/** Fails early when an adapter forgets a method. */
export function assertRentalStore(store) {
  for (const name of ['tool', 'customer', 'rentals', 'save'])
    if (typeof store[name] !== 'function') throw new TypeError(`the rental store has no ${name}()`);
  return store;
}
