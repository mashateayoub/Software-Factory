import { createCustomersRepository } from './repository.js';
import { customersRoutes } from './routes.js';
import { createCustomersService } from './service.js';

export function customers(ctx) {
  const repository = createCustomersRepository();
  const service = createCustomersService(ctx, repository);
  return { service, routes: customersRoutes(service, repository) };
}
