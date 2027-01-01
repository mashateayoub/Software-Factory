import { page } from '../../core/paging.js';

export function invoicesRoutes(service) {
  return [
    ['GET', '/invoices', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/invoices', (_, { body }) => service.create(body)],
    ['GET', '/invoices/:id', ({ id }) => service.get(id)],
    ['PUT', '/invoices/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
