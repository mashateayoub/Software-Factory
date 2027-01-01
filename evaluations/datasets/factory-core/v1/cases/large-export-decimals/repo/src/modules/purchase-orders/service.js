import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { fields, firstState, states } from './schema.js';

export function createPurchaseOrdersService(ctx, repository) {
  const { clock, events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.suppliers.get(input.supplierId);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('purchase-orders.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`purchase-orders.${status}`, after);
      return after;
    },

    /** Orders that a supplier should have delivered, the oldest first. */
    lateOrders() {
      return repository.late(clock.today()).sort((a, b) => a.expectedOn.localeCompare(b.expectedOn));
    },
  };
}
