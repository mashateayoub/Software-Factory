import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { fields, firstState, states } from './schema.js';

export function createCustomsService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.purchaseOrders.get(input.purchaseOrderId);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('customs.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`customs.${status}`, after);
      return after;
    },

    /** Duty that customs still wants from us, in euro cents. */
    openDuty() {
      return repository.waiting().reduce((sum, e) => sum + e.dutyEurCents, 0);
    },
  };
}
