import { page } from '../../core/paging.js';

export function customersRoutes(service, repository) {
  return [
    ['GET', '/customers', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/customers', (_, { body }) => service.create(body)],
    ['GET', '/customers/over-limit', () => repository.overLimit()],
    ['GET', '/customers/:id', ({ id }) => service.get(id)],
    ['PUT', '/customers/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
