import { Table } from '../../core/table.js';

export function createCustomsRepository() {
  const table = new Table('customs entry', 'CE');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    waiting: () => table.find((e) => e.status === 'declared' || e.status === 'inspected'),
    byTariff: (tariffCode) => table.find((e) => e.tariffCode.startsWith(tariffCode)),
  };
}
