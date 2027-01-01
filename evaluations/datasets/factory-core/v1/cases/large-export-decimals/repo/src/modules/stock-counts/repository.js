import { Table } from '../../core/table.js';

export function createStockCountsRepository() {
  const table = new Table('stock count', 'SC');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    forRecount: () => table.find((c) => c.status === 'recount'),
    ofProduct: (productId) => table.find((c) => c.productId === productId),
  };
}
