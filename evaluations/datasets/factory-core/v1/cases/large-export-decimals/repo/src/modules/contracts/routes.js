import { page } from '../../core/paging.js';

export function contractsRoutes(service) {
  return [
    ['GET', '/contracts', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/contracts', (_, { body }) => service.create(body)],
    ['GET', '/contracts/:id', ({ id }) => service.get(id)],
    ['PUT', '/contracts/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
