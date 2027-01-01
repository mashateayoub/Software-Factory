import { createCreditNotesRepository } from './repository.js';
import { creditNotesRoutes } from './routes.js';
import { createCreditNotesService } from './service.js';

export function creditNotes(ctx) {
  const repository = createCreditNotesRepository();
  const service = createCreditNotesService(ctx, repository);
  return { service, routes: creditNotesRoutes(service) };
}
