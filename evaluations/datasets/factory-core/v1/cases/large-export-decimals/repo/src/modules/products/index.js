import { createProductsRepository } from './repository.js';
import { productsRoutes } from './routes.js';
import { createProductsService } from './service.js';

export function products(ctx) {
  const repository = createProductsRepository();
  const service = createProductsService(ctx, repository);
  return { service, routes: productsRoutes(service) };
}
