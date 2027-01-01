import { Table } from '../../core/table.js';

export function createDeliveryRoutesRepository() {
  const table = new Table('delivery route', 'DR');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    onWeekday: (weekday) => table.find((r) => r.weekday === weekday && r.status !== 'dropped'),
    ofTruck: (truck) => table.find((r) => r.truck === truck),
  };
}
