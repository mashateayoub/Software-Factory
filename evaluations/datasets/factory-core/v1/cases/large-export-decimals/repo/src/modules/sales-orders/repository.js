import { Table } from '../../core/table.js';

export function createSalesOrdersRepository() {
  const table = new Table('sales order', 'SO');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    forDay: (date) => table.find((o) => o.deliverOn === date && o.status === 'confirmed'),
    ofCustomer: (customerId) => table.find((o) => o.customerId === customerId),
  };
}
