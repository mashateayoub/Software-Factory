import { Table } from '../../core/table.js';

export function createContractsRepository() {
  const table = new Table('contract', 'CT');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    running: (today) => table.find((c) => c.status === 'signed' && c.endsOn >= today),
    ofSupplier: (supplierId) => table.find((c) => c.supplierId === supplierId),
  };
}
