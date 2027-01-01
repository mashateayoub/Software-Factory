import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { fields, firstState, states } from './schema.js';

export function createFreightBillsService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('freight-bills.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`freight-bills.${status}`, after);
      return after;
    },

    /** A bill that costs over a fifth more per kilo than the last one on the same route needs a look. */
    looksTooHigh(id) {
      const bill = repository.get(id);
      const before = repository
        .ofCarrier(bill.carrier)
        .filter((b) => b.route === bill.route && b.currency === bill.currency && b.billedOn < bill.billedOn)
        .sort((a, b) => b.billedOn.localeCompare(a.billedOn))[0];
      return !!before && bill.cost / bill.grams > (before.cost / before.grams) * 1.2;
    },
  };
}
