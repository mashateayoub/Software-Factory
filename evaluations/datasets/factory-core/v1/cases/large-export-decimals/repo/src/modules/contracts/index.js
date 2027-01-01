import { createContractsRepository } from './repository.js';
import { contractsRoutes } from './routes.js';
import { createContractsService } from './service.js';

export function contracts(ctx) {
  const repository = createContractsRepository();
  const service = createContractsService(ctx, repository);
  return { service, routes: contractsRoutes(service) };
}
