import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { daysBetween } from '../../core/dates.js';
import { fields, firstState, states } from './schema.js';

export function createComplaintsService(ctx, repository) {
  const { clock, events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.salesOrders.get(input.salesOrderId);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('complaints.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`complaints.${status}`, after);
      return after;
    },

    /** We promise an answer within three days. */
    unanswered() {
      return repository.waiting().filter((c) => daysBetween(c.receivedOn, clock.today()) > 3);
    },
  };
}
