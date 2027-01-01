import { Table } from '../../core/table.js';

export function createColdChainRepository() {
  const table = new Table('temperature check', 'TC');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    ofTruck: (truck) => table.find((c) => c.truck === truck),
    onDay: (date) => table.find((c) => c.checkedOn === date),
  };
}
