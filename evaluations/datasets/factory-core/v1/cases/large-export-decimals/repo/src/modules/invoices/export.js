import { toCsv } from '../../core/csv.js';
import { formatMoney } from '../../core/money.js';

const HEADER = ['number', 'customer', 'issued', 'due', 'total', 'currency', 'status'];

export const exportInvoices = (invoices) =>
  toCsv(
    HEADER,
    invoices
      .filter((i) => i.status !== 'draft')
      .map((i) => [
        i.number,
        i.customerId,
        i.issuedOn,
        i.dueOn,
        formatMoney(i.total, i.currency),
        i.currency,
        i.status,
      ]),
  );
