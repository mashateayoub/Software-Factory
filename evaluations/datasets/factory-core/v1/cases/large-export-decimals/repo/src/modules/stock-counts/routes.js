import { page } from '../../core/paging.js';

export function stockCountsRoutes(service) {
  return [
    ['GET', '/stock-counts', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/stock-counts', (_, { body }) => service.create(body)],
    ['POST', '/stock-counts/:id/judge', ({ id }) => service.judge(id)],
    ['GET', '/stock-counts/:id', ({ id }) => service.get(id)],
    ['PUT', '/stock-counts/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
