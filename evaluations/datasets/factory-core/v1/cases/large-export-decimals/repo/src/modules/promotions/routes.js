import { page } from '../../core/paging.js';

export function promotionsRoutes(service) {
  return [
    ['GET', '/promotions', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/promotions', (_, { body }) => service.create(body)],
    ['GET', '/promotions/:id', ({ id }) => service.get(id)],
    ['PUT', '/promotions/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
