import { page } from '../../core/paging.js';

export function purchaseOrdersRoutes(service) {
  return [
    ['GET', '/purchase-orders', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/purchase-orders', (_, { body }) => service.create(body)],
    ['GET', '/purchase-orders/late', () => service.lateOrders()],
    ['GET', '/purchase-orders/:id', ({ id }) => service.get(id)],
    ['PUT', '/purchase-orders/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
