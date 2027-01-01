import { createHash } from 'node:crypto';

export const MAX_PLAN_BYTES = 25 * 1024 * 1024;
const PDF_START = '%PDF-';

export class PlanError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Keeps plans in memory by their content, so the same file is stored once. */
export function createPlanStore() {
  const plans = new Map();
  return {
    add(body) {
      if (body.length > MAX_PLAN_BYTES) throw new PlanError(413, 'a plan can have 25 MB at most');
      if (body.subarray(0, PDF_START.length).toString('latin1') !== PDF_START)
        throw new PlanError(422, 'a plan must be a PDF');
      const id = createHash('sha256').update(body).digest('hex').slice(0, 16);
      const isNew = !plans.has(id);
      plans.set(id, body);
      return { id, bytes: body.length, isNew };
    },
    get: (id) => plans.get(id),
  };
}
