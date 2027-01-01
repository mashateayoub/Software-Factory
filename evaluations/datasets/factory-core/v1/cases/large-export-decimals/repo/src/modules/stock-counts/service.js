import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { fields, firstState, states } from './schema.js';

export function createStockCountsService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.products.get(input.productId);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('stock-counts.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`stock-counts.${status}`, after);
      return after;
    },

    /** Differences above two percent are counted again. */
    judge(id) {
      const count = repository.get(id);
      const difference = Math.abs(count.countedGrams - count.expectedGrams);
      return this.changeStatus(id, difference * 50 > count.expectedGrams ? 'recount' : 'accepted');
    },
  };
}
