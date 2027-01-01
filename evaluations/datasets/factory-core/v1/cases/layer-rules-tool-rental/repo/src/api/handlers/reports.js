import { overdueReport } from '../../app/overdue-report.js';
import { formatCents } from '../../shared/money.js';

export const getOverdue = async (container) => ({ status: 200, body: await overdueReport(container) });

export const getDepositTotal = ({ store }) => {
  const held = store.rentals().filter((r) => r.status !== 'returned');
  return { status: 200, body: { total: formatCents(held.reduce((sum, r) => sum + r.deposit, 0)) } };
};
