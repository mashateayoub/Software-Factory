import { createSalesOrdersRepository } from './repository.js';
import { salesOrdersRoutes } from './routes.js';
import { createSalesOrdersService } from './service.js';

export function salesOrders(ctx) {
  const repository = createSalesOrdersRepository();
  const service = createSalesOrdersService(ctx, repository);
  return { service, routes: salesOrdersRoutes(service) };
}
