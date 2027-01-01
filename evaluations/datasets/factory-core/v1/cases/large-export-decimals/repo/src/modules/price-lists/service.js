import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { RuleError } from '../../core/errors.js';
import { fields, firstState, states } from './schema.js';

export function createPriceListsService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.products.get(input.productId);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('price-lists.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`price-lists.${status}`, after);
      return after;
    },

    /** The newest price that is valid on a day. */
    priceOn(productId, group, currency, date) {
      const valid = repository
        .forProduct(productId, group)
        .filter((p) => p.currency === currency && p.validFrom <= date && (!p.validTo || date <= p.validTo))
        .sort((a, b) => b.validFrom.localeCompare(a.validFrom));
      if (!valid.length) throw new RuleError('NO_PRICE', `there is no price for ${productId} on ${date}`);
      return valid[0].price;
    },
  };
}
