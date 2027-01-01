import { Table } from '../../core/table.js';

export function createPriceListsRepository() {
  const table = new Table('price', 'PL');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    forProduct: (productId, group) =>
      table.find((p) => p.productId === productId && p.customerGroup === group && p.status === 'active'),
  };
}
