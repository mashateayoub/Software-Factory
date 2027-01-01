import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { fields, firstState, states } from './schema.js';

export function createInvoicesService(ctx, repository) {
  const { clock, events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.customers.get(input.customerId);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('invoices.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`invoices.${status}`, after);
      return after;
    },

    /** Runs every night. Returns the invoices that became overdue today. */
    markOverdue() {
      const today = clock.today();
      return repository
        .unpaid()
        .filter((i) => i.status === 'sent' && i.dueOn < today)
        .map((i) => this.changeStatus(i.id, 'overdue'));
    },
  };
}
