import { createStockCountsRepository } from './repository.js';
import { stockCountsRoutes } from './routes.js';
import { createStockCountsService } from './service.js';

export function stockCounts(ctx) {
  const repository = createStockCountsRepository();
  const service = createStockCountsService(ctx, repository);
  return { service, routes: stockCountsRoutes(service) };
}
