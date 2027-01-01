import { page } from '../../core/paging.js';

export function complaintsRoutes(service) {
  return [
    ['GET', '/complaints', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/complaints', (_, { body }) => service.create(body)],
    ['GET', '/complaints/:id', ({ id }) => service.get(id)],
    ['PUT', '/complaints/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
