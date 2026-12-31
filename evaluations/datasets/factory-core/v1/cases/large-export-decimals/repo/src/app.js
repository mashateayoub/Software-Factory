import { coldChain } from './modules/cold-chain/index.js';
import { complaints } from './modules/complaints/index.js';
import { contracts } from './modules/contracts/index.js';
import { crateDeposits } from './modules/crate-deposits/index.js';
import { creditNotes } from './modules/credit-notes/index.js';
import { customers } from './modules/customers/index.js';
import { customs } from './modules/customs/index.js';
import { deliveryRoutes } from './modules/delivery-routes/index.js';
import { freightBills } from './modules/freight-bills/index.js';
import { invoices } from './modules/invoices/index.js';
import { payments } from './modules/payments/index.js';
import { priceLists } from './modules/price-lists/index.js';
import { products } from './modules/products/index.js';
import { promotions } from './modules/promotions/index.js';
import { purchaseOrders } from './modules/purchase-orders/index.js';
import { salesOrders } from './modules/sales-orders/index.js';
import { stockCounts } from './modules/stock-counts/index.js';
import { suppliers } from './modules/suppliers/index.js';
import { systemClock } from './core/dates.js';
import { createEvents } from './core/events.js';
import { createRouter } from './core/router.js';

const MODULES = {
  customers,
  suppliers,
  products,
  priceLists,
  salesOrders,
  purchaseOrders,
  invoices,
  creditNotes,
  payments,
  freightBills,
  crateDeposits,
  customs,
  promotions,
  stockCounts,
  coldChain,
  complaints,
  contracts,
  deliveryRoutes,
};

/** Starts all modules. They reach each other through `ctx.services`. */
export function createApp({ clock = systemClock } = {}) {
  const ctx = { clock, events: createEvents(), services: {} };
  const routes = [];
  for (const [name, start] of Object.entries(MODULES)) {
    const module = start(ctx);
    ctx.services[name] = module.service;
    routes.push(...module.routes);
  }
  ctx.events.on('invoices.sent', (i) => ctx.services.customers.addToBalance(i.customerId, i.total));
  ctx.events.on('invoices.paid', (i) => ctx.services.customers.addToBalance(i.customerId, -i.total));
  return { services: ctx.services, events: ctx.events, handle: createRouter(routes) };
}
