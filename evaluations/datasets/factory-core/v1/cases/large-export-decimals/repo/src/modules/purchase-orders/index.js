import { createPurchaseOrdersRepository } from './repository.js';
import { purchaseOrdersRoutes } from './routes.js';
import { createPurchaseOrdersService } from './service.js';

export function purchaseOrders(ctx) {
  const repository = createPurchaseOrdersRepository();
  const service = createPurchaseOrdersService(ctx, repository);
  return { service, routes: purchaseOrdersRoutes(service) };
}
