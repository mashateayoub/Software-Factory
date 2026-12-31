import { createSuppliersRepository } from './repository.js';
import { suppliersRoutes } from './routes.js';
import { createSuppliersService } from './service.js';

export function suppliers(ctx) {
  const repository = createSuppliersRepository();
  const service = createSuppliersService(ctx, repository);
  return { service, routes: suppliersRoutes(service) };
}
