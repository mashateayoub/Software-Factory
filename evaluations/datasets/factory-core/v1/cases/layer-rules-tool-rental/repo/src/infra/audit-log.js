import { appendFileSync } from 'node:fs';
import { systemClock } from '../shared/clock.js';

export function appendAudit(path, action, details) {
  appendFileSync(path, JSON.stringify({ on: systemClock.today(), action, ...details }) + '\n');
}
