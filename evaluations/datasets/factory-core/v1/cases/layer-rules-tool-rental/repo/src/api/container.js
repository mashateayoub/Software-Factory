import { join } from 'node:path';
import { CATEGORIES } from '../domain/tool.js';
import { appendAudit } from '../infra/audit-log.js';
import { JsonStore } from '../infra/json-store.js';
import { mailOutbox } from '../infra/mail-outbox.js';
import { systemClock } from '../shared/clock.js';

/** Everything the handlers need, built once at the start. */
export function createContainer(folder) {
  return {
    store: new JsonStore(folder),
    notifier: mailOutbox(join(folder, 'outbox.jsonl')),
    clock: systemClock,
    audit: (action, details) => appendAudit(join(folder, 'audit.jsonl'), action, details),
    categories: CATEGORIES,
  };
}
