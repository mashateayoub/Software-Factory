import { Table } from '../../core/table.js';

export function createCustomersRepository() {
  const table = new Table('customer', 'CU', { unique: ['name'] });
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    /** Customers that owe more than they may. */
    overLimit: () => table.find((c) => c.status === 'active' && c.openBalance > c.creditLimit),
    inCity: (city) => table.find((c) => c.city.toLowerCase() === city.toLowerCase()),
  };
}
