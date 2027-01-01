import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { addDays } from '../../core/dates.js';
import { fields, firstState, states } from './schema.js';

export function createCrateDepositsService(ctx, repository) {
  const { clock, events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('crate-deposits.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`crate-deposits.${status}`, after);
      return after;
    },

    /** Crates that are out for more than 60 days are charged as lost. */
    chargeLost() {
      const limit = addDays(clock.today(), -60);
      return repository
        .find((d) => d.status === 'out' && d.handedOutOn < limit)
        .map((d) => this.changeStatus(d.id, 'lost'));
    },
  };
}
