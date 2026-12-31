import { page } from '../../core/paging.js';

export function freightBillsRoutes(service, repository) {
  return [
    ['GET', '/freight-bills', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/freight-bills', (_, { body }) => service.create(body)],
    ['GET', '/freight-bills/disputed', () => repository.disputed()],
    ['GET', '/freight-bills/:id', ({ id }) => service.get(id)],
    ['PUT', '/freight-bills/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
