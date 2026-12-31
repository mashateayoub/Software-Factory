import { createCrateDepositsRepository } from './repository.js';
import { crateDepositsRoutes } from './routes.js';
import { createCrateDepositsService } from './service.js';

export function crateDeposits(ctx) {
  const repository = createCrateDepositsRepository();
  const service = createCrateDepositsService(ctx, repository);
  return { service, routes: crateDepositsRoutes(service) };
}
