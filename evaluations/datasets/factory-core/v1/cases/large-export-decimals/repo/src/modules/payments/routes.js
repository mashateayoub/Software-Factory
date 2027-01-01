import { page } from '../../core/paging.js';

export function paymentsRoutes(service) {
  return [
    ['GET', '/payments', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/payments', (_, { body }) => service.create(body)],
    ['POST', '/payments/:id/match', ({ id }) => service.match(id)],
    ['GET', '/payments/:id', ({ id }) => service.get(id)],
    ['PUT', '/payments/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
