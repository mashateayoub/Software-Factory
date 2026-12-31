import { page } from '../../core/paging.js';

export function suppliersRoutes(service) {
  return [
    ['GET', '/suppliers', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/suppliers', (_, { body }) => service.create(body)],
    ['GET', '/suppliers/:id', ({ id }) => service.get(id)],
    ['PUT', '/suppliers/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
