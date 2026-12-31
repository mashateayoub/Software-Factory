import { page } from '../../core/paging.js';

export function coldChainRoutes(service) {
  return [
    ['GET', '/cold-chain', (_, { query }) => page(service.list(query.status), query)],
    ['POST', '/cold-chain', (_, { body }) => service.create(body)],
    ['GET', '/cold-chain/:id', ({ id }) => service.get(id)],
    ['PUT', '/cold-chain/:id/status', ({ id }, { body }) => service.changeStatus(id, body.status)],
  ];
}
