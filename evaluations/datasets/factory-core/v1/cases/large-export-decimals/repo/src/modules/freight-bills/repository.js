import { Table } from '../../core/table.js';

export function createFreightBillsRepository() {
  const table = new Table('freight bill', 'FB');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    ofCarrier: (carrier) => table.find((b) => b.carrier === carrier),
    disputed: () => table.find((b) => b.status === 'disputed'),
  };
}
