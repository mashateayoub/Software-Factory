import { Table } from '../../core/table.js';

export function createProductsRepository() {
  const table = new Table('product', 'PR', { unique: ['name'] });
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    ofSupplier: (supplierId) => table.find((p) => p.supplierId === supplierId && p.status === 'listed'),
    inStorage: (storage) => table.find((p) => p.storage === storage),
  };
}
