import { Table } from '../../core/table.js';

export function createPromotionsRepository() {
  const table = new Table('promotion', 'PM');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    runningOn: (date) => table.find((p) => p.status === 'running' && p.startsOn <= date && date <= p.endsOn),
    ofProduct: (productId) => table.find((p) => p.productId === productId),
  };
}
