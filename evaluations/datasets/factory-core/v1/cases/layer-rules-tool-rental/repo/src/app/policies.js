import { openRentals } from './book-rental.js';
import { quote } from './quote.js';

/** Private customers with an open rental get shorter periods. */
export function maximumDays(store, customer) {
  if (customer.trade) return 90;
  return openRentals(store, customer.id).length ? 14 : 28;
}

/** Above this amount a colleague signs the contract too. */
export function needsSecondSignature(store, request) {
  const q = quote(store, request);
  return q.ok && q.value.deposit > 200_000;
}
