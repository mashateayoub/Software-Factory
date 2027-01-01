import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { RuleError } from '../../core/errors.js';
import { fields, firstState, states } from './schema.js';

export function createSalesOrdersService(ctx, repository) {
  const { clock, events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.customers.assertMayOrder(input.customerId, input.total, input.currency);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('sales-orders.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`sales-orders.${status}`, after);
      return after;
    },

    /** Orders for the next day can be cancelled until the evening before; the driver has loaded them after that. */
    cancel(id) {
      const order = repository.get(id);
      if (order.deliverOn <= clock.today())
        throw new RuleError('TOO_LATE', 'the order is already on its way');
      return this.changeStatus(id, 'cancelled');
    },
  };
}
