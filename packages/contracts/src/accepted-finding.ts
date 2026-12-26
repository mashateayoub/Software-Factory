import { z } from 'zod';
import { ScanKindSchema } from './quality.js';

/** A scanner finding that counts in a gate, as a person can refer to it. */
export const GateFindingSchema = z.object({
  scan: ScanKindSchema,
  /** Names exactly this finding: the same problem somewhere else has another one. */
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/),
  /** Advisory or rule. */
  id: z.string(),
  /** The package, file or image. */
  subject: z.string(),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  detail: z.string(),
});
export type GateFinding = z.infer<typeof GateFindingSchema>;

/** The last day it holds, in UTC. */
const Day = z.iso.date();

/** One finding a person decided to live with until a date (ADR 0018). Everything else still blocks. */
export const AcceptedFindingSchema = GateFindingSchema.extend({
  accepted: z.object({
    id: z.string(),
    projectId: z.string(),
    reason: z.string(),
    until: Day,
    by: z.string(),
    at: z.string(),
  }),
});
export type AcceptedFinding = z.infer<typeof AcceptedFindingSchema>;

/** A finding is accepted from the gate that reported it, so its text is the scanner's, not the caller's. */
export const AcceptFindingInputSchema = z
  .object({
    taskId: z.string().min(1).optional(),
    releaseId: z.string().min(1).optional(),
    fingerprint: GateFindingSchema.shape.fingerprint,
    reason: z.string().trim().min(10, 'say why this can be accepted').max(1_000),
    until: Day,
  })
  .refine((v) => !!v.taskId !== !!v.releaseId, 'name the task or the release that reported it');

export const acceptanceExpired = (a: Pick<AcceptedFinding, 'accepted'>, now: Date) =>
  a.accepted.until < now.toISOString().slice(0, 10);
