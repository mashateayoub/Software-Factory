import { createInvoicesRepository } from './repository.js';
import { invoicesRoutes } from './routes.js';
import { createInvoicesService } from './service.js';

export function invoices(ctx) {
  const repository = createInvoicesRepository();
  const service = createInvoicesService(ctx, repository);
  return { service, routes: invoicesRoutes(service) };
}
