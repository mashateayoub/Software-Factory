import { Table } from '../../core/table.js';

export function createComplaintsRepository() {
  const table = new Table('complaint', 'CO');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    waiting: () => table.find((c) => c.status === 'new'),
    ofOrder: (salesOrderId) => table.find((c) => c.salesOrderId === salesOrderId),
  };
}
