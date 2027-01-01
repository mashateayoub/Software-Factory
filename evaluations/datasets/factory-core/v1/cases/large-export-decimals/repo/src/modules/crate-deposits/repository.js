import { Table } from '../../core/table.js';

export function createCrateDepositsRepository() {
  const table = new Table('crate deposit', 'CD');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    outWith: (partnerId) => table.find((d) => d.partnerId === partnerId && d.status === 'out'),
    since: (date) => table.find((d) => d.handedOutOn >= date),
  };
}
