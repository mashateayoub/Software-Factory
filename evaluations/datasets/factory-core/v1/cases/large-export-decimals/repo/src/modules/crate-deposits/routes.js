import { page } from '../../core/paging.js';

export function crateDepositsRoutes(service) {
  return [
    ['GET', '/crate-deposits', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/crate-deposits', (_, { body }) => service.create(body)],
    ['GET', '/crate-deposits/:id', ({ id }) => service.get(id)],
    ['PUT', '/crate-deposits/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
