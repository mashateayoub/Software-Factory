import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { RuleError } from '../../core/errors.js';
import { fields, firstState, states } from './schema.js';

export function createCustomersService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('customers.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`customers.${status}`, after);
      return after;
    },

    /** Throws when the customer cannot order for this amount now. */
    assertMayOrder(id, amount, currency) {
      const customer = repository.get(id);
      if (customer.status !== 'active')
        throw new RuleError('CUSTOMER_BLOCKED', `customer ${id} is ${customer.status}`);
      if (currency !== customer.currency)
        throw new RuleError('WRONG_CURRENCY', `customer ${id} pays in ${customer.currency}`);
      if (customer.openBalance + amount > customer.creditLimit)
        throw new RuleError('CREDIT_LIMIT', 'the credit limit is not enough', { open: customer.openBalance });
    },

    addToBalance(id, amount) {
      const customer = repository.get(id);
      return repository.update(id, { openBalance: customer.openBalance + amount });
    },
  };
}
