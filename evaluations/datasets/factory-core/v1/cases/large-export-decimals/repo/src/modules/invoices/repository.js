import { Table } from '../../core/table.js';

export function createInvoicesRepository() {
  const table = new Table('invoice', 'IN', { unique: ['number'] });
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    unpaid: () => table.find((i) => i.status === 'sent' || i.status === 'overdue'),
    ofCustomer: (customerId) => table.find((i) => i.customerId === customerId),
  };
}
