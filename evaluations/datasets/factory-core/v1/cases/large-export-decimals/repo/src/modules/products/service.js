import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { addDays } from '../../core/dates.js';
import { fields, firstState, states } from './schema.js';

export function createProductsService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.suppliers.get(input.supplierId);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('products.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`products.${status}`, after);
      return after;
    },

    /** Goods must reach the customer with at least a third of their shelf life left. */
    lastSaleDate(id, producedOn) {
      const product = repository.get(id);
      return addDays(producedOn, Math.floor((product.shelfLifeDays * 2) / 3));
    },
  };
}
