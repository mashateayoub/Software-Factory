import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { fields, firstState, states } from './schema.js';

export function createPromotionsService(ctx, repository) {
  const { clock, events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.products.get(input.productId);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('promotions.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`promotions.${status}`, after);
      return after;
    },

    /** The best promotion counts; two promotions are never added up. */
    discounted(productId, price) {
      const best = Math.max(
        0,
        ...repository
          .runningOn(clock.today())
          .filter((p) => p.productId === productId)
          .map((p) => p.discountBp),
      );
      return Math.round((price * (10_000 - best)) / 10_000);
    },
  };
}
