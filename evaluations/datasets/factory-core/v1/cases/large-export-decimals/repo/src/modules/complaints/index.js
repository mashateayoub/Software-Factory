import { createComplaintsRepository } from './repository.js';
import { complaintsRoutes } from './routes.js';
import { createComplaintsService } from './service.js';

export function complaints(ctx) {
  const repository = createComplaintsRepository();
  const service = createComplaintsService(ctx, repository);
  return { service, routes: complaintsRoutes(service) };
}
