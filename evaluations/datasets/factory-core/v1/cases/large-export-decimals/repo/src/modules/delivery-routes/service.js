import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { fields, firstState, states } from './schema.js';

export function createDeliveryRoutesService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('delivery-routes.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`delivery-routes.${status}`, after);
      return after;
    },

    /** Whether another load fits on the truck of this route. */
    fits(id, loads) {
      const route = repository.get(id);
      return loads.reduce((sum, grams) => sum + grams, 0) <= route.capacityGrams;
    },
  };
}
