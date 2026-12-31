import { createPriceListsRepository } from './repository.js';
import { priceListsRoutes } from './routes.js';
import { createPriceListsService } from './service.js';

export function priceLists(ctx) {
  const repository = createPriceListsRepository();
  const service = createPriceListsService(ctx, repository);
  return { service, routes: priceListsRoutes(service) };
}
