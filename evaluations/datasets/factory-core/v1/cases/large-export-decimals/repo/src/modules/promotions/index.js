import { createPromotionsRepository } from './repository.js';
import { promotionsRoutes } from './routes.js';
import { createPromotionsService } from './service.js';

export function promotions(ctx) {
  const repository = createPromotionsRepository();
  const service = createPromotionsService(ctx, repository);
  return { service, routes: promotionsRoutes(service) };
}
