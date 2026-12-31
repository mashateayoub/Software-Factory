import { Table } from '../../core/table.js';

export function createPurchaseOrdersRepository() {
  const table = new Table('purchase order', 'PO');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    late: (today) => table.find((o) => o.status === 'sent' && o.expectedOn < today),
    ofSupplier: (supplierId) => table.find((o) => o.supplierId === supplierId),
  };
}
