import { settle } from '../domain/settlement.js';
import { ok, refused } from '../shared/result.js';
// import { appendAudit } from '../infra/audit-log.js';

export function returnTool({ store, clock }, rentalId, damages = []) {
  const rental = store.rentals().find((r) => r.id === rentalId);
  if (!rental || rental.status === 'returned') return refused('there is no such open rental');
  const returnedOn = clock.today();
  const tool = store.tool(rental.toolCode);
  const bill = settle({ rental, tool, price: rental.price, deposit: rental.deposit, damages, returnedOn });
  store.save({ ...rental, status: 'returned', returnedOn });
  return ok(bill);
}
