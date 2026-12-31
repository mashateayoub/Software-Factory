import { Table } from '../../core/table.js';

export function createSuppliersRepository() {
  const table = new Table('supplier', 'SU', { unique: ['name'] });
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    approved: () => table.find((s) => s.status === 'approved'),
    fromCountry: (country) => table.find((s) => s.country === country),
  };
}
