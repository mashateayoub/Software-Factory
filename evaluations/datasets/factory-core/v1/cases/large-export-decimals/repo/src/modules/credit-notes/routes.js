import { page } from '../../core/paging.js';

export function creditNotesRoutes(service) {
  return [
    ['GET', '/credit-notes', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/credit-notes', (_, { body }) => service.create(body)],
    ['GET', '/credit-notes/:id', ({ id }) => service.get(id)],
    ['PUT', '/credit-notes/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
