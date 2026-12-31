import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { RuleError } from '../../core/errors.js';
import { fields, firstState, states } from './schema.js';

export function createCreditNotesService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.invoices.get(input.invoiceId);
      this.assertFits(input.invoiceId, input.amount);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('credit-notes.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`credit-notes.${status}`, after);
      return after;
    },

    /** All credit notes of an invoice together are never more than the invoice. Amounts are negative. */
    assertFits(invoiceId, amount) {
      const invoice = ctx.services.invoices.get(invoiceId);
      const before = repository.ofInvoice(invoiceId).reduce((sum, n) => sum + n.amount, 0);
      if (invoice.total + before + amount < 0)
        throw new RuleError('TOO_MUCH', 'the credit is more than the invoice');
    },
  };
}
