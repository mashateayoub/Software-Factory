import { createDeliveryRoutesRepository } from './repository.js';
import { deliveryRoutesRoutes } from './routes.js';
import { createDeliveryRoutesService } from './service.js';

export function deliveryRoutes(ctx) {
  const repository = createDeliveryRoutesRepository();
  const service = createDeliveryRoutesService(ctx, repository);
  return { service, routes: deliveryRoutesRoutes(service) };
}
