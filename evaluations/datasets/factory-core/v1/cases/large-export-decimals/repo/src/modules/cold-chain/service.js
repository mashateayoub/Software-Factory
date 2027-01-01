import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { fields, firstState, states } from './schema.js';

export function createColdChainService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('cold-chain.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`cold-chain.${status}`, after);
      return after;
    },

    /** Cool goods stay at or below 7 degrees, frozen ones at or below -18. */
    tooWarm(date) {
      const limit = { cool: 70, frozen: -180 };
      return repository.onDay(date).filter((c) => c.tenthsCelsius > limit[c.compartment]);
    },
  };
}
