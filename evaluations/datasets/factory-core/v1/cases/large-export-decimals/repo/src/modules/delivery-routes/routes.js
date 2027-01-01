import { page } from '../../core/paging.js';

export function deliveryRoutesRoutes(service) {
  return [
    ['GET', '/delivery-routes', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/delivery-routes', (_, { body }) => service.create(body)],
    ['GET', '/delivery-routes/:id', ({ id }) => service.get(id)],
    ['PUT', '/delivery-routes/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
