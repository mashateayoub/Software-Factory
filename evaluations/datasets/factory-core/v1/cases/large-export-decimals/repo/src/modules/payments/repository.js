import { Table } from '../../core/table.js';

export function createPaymentsRepository() {
  const table = new Table('payment', 'PA');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    ofInvoice: (invoiceId) => table.find((p) => p.invoiceId === invoiceId && p.status !== 'returned'),
    receivedOn: (date) => table.find((p) => p.receivedOn === date),
  };
}
