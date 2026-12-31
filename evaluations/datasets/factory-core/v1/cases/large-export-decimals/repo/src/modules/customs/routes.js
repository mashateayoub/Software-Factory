import { page } from '../../core/paging.js';

export function customsRoutes(service) {
  return [
    ['GET', '/customs', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/customs', (_, { body }) => service.create(body)],
    ['GET', '/customs/open-duty', () => ({ eurCents: service.openDuty() })],
    ['GET', '/customs/:id', ({ id }) => service.get(id)],
    ['PUT', '/customs/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
