import { createRental, mayRent } from '../domain/index.js';
import { newId } from '../shared/ids.js';
import { ok, refused } from '../shared/result.js';
import { isFree } from './availability.js';
import { quote } from './quote.js';

export const openRentals = (store, customerId) =>
  store.rentals().filter((r) => r.customerId === customerId && r.status !== 'returned');

export function bookRental({ store, notifier }, request) {
  const q = quote(store, request);
  if (!q.ok) return q;
  const tool = store.tool(request.toolCode);
  const customer = store.customer(request.customerId);
  const reason = mayRent(customer, tool);
  if (reason) return refused(reason);
  if (!isFree(store, tool.code, request.from, request.to)) return refused('the tool is already booked');
  const rental = { ...createRental({ id: newId('R'), tool, customer, ...request }), ...q.value };
  store.save(rental);
  notifier.send(customer.id, `Booking ${rental.id}`, `${tool.name} from ${rental.from} to ${rental.to}`);
  return ok(rental);
}
