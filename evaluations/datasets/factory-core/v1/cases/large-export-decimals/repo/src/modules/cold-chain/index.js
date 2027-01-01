import { createColdChainRepository } from './repository.js';
import { coldChainRoutes } from './routes.js';
import { createColdChainService } from './service.js';

export function coldChain(ctx) {
  const repository = createColdChainRepository();
  const service = createColdChainService(ctx, repository);
  return { service, routes: coldChainRoutes(service) };
}
