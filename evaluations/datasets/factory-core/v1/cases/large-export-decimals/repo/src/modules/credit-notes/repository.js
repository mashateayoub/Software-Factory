import { Table } from '../../core/table.js';

export function createCreditNotesRepository() {
  const table = new Table('credit note', 'CN');
  return {
    insert: (values) => table.insert(values),
    get: (id) => table.get(id),
    update: (id, changes) => table.update(id, changes),
    find: (matches) => table.find(matches),
    ofInvoice: (invoiceId) => table.find((n) => n.invoiceId === invoiceId && n.status !== 'dropped'),
    byReason: (reason) => table.find((n) => n.reason === reason),
  };
}
