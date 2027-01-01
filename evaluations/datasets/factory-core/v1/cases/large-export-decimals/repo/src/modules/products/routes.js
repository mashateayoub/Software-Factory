import { page } from '../../core/paging.js';

export function productsRoutes(service) {
  return [
    ['GET', '/products', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/products', (_, { body }) => service.create(body)],
    ['GET', '/products/:id', ({ id }) => service.get(id)],
    ['PUT', '/products/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
