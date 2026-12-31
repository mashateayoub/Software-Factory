import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { daysBetween } from '../../core/dates.js';
import { fields, firstState, states } from './schema.js';

export function createSuppliersService(ctx, repository) {
  const { clock, events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('suppliers.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`suppliers.${status}`, after);
      return after;
    },

    /** The fastest approved supplier that can deliver before a day. */
    fastestBefore(date) {
      const days = daysBetween(clock.today(), date);
      return repository
        .approved()
        .filter((s) => s.deliveryDays <= days)
        .sort((a, b) => a.deliveryDays - b.deliveryDays)[0];
    },
  };
}
