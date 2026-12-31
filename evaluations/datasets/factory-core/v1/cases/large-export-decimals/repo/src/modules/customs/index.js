import { createCustomsRepository } from './repository.js';
import { customsRoutes } from './routes.js';
import { createCustomsService } from './service.js';

export function customs(ctx) {
  const repository = createCustomsRepository();
  const service = createCustomsService(ctx, repository);
  return { service, routes: customsRoutes(service) };
}
