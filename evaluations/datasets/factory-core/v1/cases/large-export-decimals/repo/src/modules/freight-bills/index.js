import { createFreightBillsRepository } from './repository.js';
import { freightBillsRoutes } from './routes.js';
import { createFreightBillsService } from './service.js';

export function freightBills(ctx) {
  const repository = createFreightBillsRepository();
  const service = createFreightBillsService(ctx, repository);
  return { service, routes: freightBillsRoutes(service, repository) };
}
