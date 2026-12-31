import { exportColdChain } from './modules/cold-chain/export.js';
import { exportComplaints } from './modules/complaints/export.js';
import { exportContracts } from './modules/contracts/export.js';
import { exportCrateDeposits } from './modules/crate-deposits/export.js';
import { exportCreditNotes } from './modules/credit-notes/export.js';
import { exportCustomers } from './modules/customers/export.js';
import { exportCustoms } from './modules/customs/export.js';
import { exportFreightBills } from './modules/freight-bills/export.js';
import { exportInvoices } from './modules/invoices/export.js';
import { exportPayments } from './modules/payments/export.js';
import { exportPriceLists } from './modules/price-lists/export.js';
import { exportProducts } from './modules/products/export.js';
import { exportPromotions } from './modules/promotions/export.js';
import { exportPurchaseOrders } from './modules/purchase-orders/export.js';
import { exportStockCounts } from './modules/stock-counts/export.js';
import { exportSuppliers } from './modules/suppliers/export.js';

/** Every CSV export by the name people use on the command line. Each takes the rows and returns the text. */
export const EXPORTS = {
  'cold-chain': exportColdChain,
  complaints: exportComplaints,
  contracts: exportContracts,
  'crate-deposits': exportCrateDeposits,
  'credit-notes': exportCreditNotes,
  customers: exportCustomers,
  customs: exportCustoms,
  'freight-bills': exportFreightBills,
  invoices: exportInvoices,
  payments: exportPayments,
  'price-lists': exportPriceLists,
  products: exportProducts,
  promotions: exportPromotions,
  'purchase-orders': exportPurchaseOrders,
  'stock-counts': exportStockCounts,
  suppliers: exportSuppliers,
};

export function exportCsv(name, rows) {
  if (!Object.hasOwn(EXPORTS, name)) throw new RangeError(`no such export: ${name}`);
  return EXPORTS[name](rows);
}
