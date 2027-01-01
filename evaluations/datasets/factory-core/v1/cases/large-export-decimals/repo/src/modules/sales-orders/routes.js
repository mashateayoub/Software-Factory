import { page } from '../../core/paging.js';

export function salesOrdersRoutes(service) {
  return [
    ['GET', '/sales-orders', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/sales-orders', (_, { body }) => service.create(body)],
    ['POST', '/sales-orders/:id/cancel', ({ id }) => service.cancel(id)],
    ['GET', '/sales-orders/:id', ({ id }) => service.get(id)],
    ['PUT', '/sales-orders/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
