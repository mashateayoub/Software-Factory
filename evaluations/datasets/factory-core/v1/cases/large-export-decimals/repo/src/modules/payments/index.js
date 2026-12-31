import { createPaymentsRepository } from './repository.js';
import { paymentsRoutes } from './routes.js';
import { createPaymentsService } from './service.js';

export function payments(ctx) {
  const repository = createPaymentsRepository();
  const service = createPaymentsService(ctx, repository);
  return { service, routes: paymentsRoutes(service) };
}
