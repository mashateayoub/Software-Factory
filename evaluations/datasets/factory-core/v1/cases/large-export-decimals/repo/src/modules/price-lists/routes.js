import { page } from '../../core/paging.js';

export function priceListsRoutes(service) {
  return [
    ['GET', '/price-lists', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/price-lists', (_, { body }) => service.create(body)],
    ['GET', '/price-lists/:id', ({ id }) => service.get(id)],
    ['PUT', '/price-lists/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
