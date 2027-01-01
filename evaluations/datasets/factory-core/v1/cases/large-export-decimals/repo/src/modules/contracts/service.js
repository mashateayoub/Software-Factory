import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { fields, firstState, states } from './schema.js';

export function createContractsService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.suppliers.get(input.supplierId);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('contracts.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`contracts.${status}`, after);
      return after;
    },

    /** The bonus is paid when the orders of the contract reach the agreed minimum. */
    bonus(id, ordered) {
      const contract = repository.get(id);
      if (ordered < contract.minimumValue) return 0;
      return Math.round((ordered * (contract.bonusBp ?? 0)) / 10_000);
    },
  };
}
