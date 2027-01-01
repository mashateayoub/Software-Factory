import { assertTransition } from '../../core/states.js';
import { validate } from '../../core/validate.js';
import { fields, firstState, states } from './schema.js';

export function createPaymentsService(ctx, repository) {
  const { events } = ctx;
  return {
    create(input) {
      validate(fields, input);
      ctx.services.invoices.get(input.invoiceId);
      const created = repository.insert({ ...input, status: firstState });
      events.emit('payments.created', created);
      return created;
    },

    get: (id) => repository.get(id),

    list: (status) => repository.find((r) => !status || r.status === status),

    changeStatus(id, status) {
      const before = repository.get(id);
      assertTransition(states, before.status, status);
      const after = repository.update(id, { status });
      events.emit(`payments.${status}`, after);
      return after;
    },

    /** Marks the invoice as paid once all its payments together cover it. */
    match(id) {
      const payment = this.changeStatus(id, 'matched');
      const invoice = ctx.services.invoices.get(payment.invoiceId);
      const paid = repository.ofInvoice(invoice.id).reduce((sum, p) => sum + p.amount, 0);
      if (paid >= invoice.total) ctx.services.invoices.changeStatus(invoice.id, 'paid');
      return payment;
    },
  };
}
