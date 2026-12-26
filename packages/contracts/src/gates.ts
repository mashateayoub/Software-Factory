import { z } from 'zod';
import { GateFindingSchema } from './accepted-finding.js';

export const GateStatusSchema = z.enum([
  'PASSED',
  'FAILED',
  'WARNING',
  'NOT_APPLICABLE',
  'APPROVAL_REQUIRED',
]);
export type GateStatus = z.infer<typeof GateStatusSchema>;

export const GateIdSchema = z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
export type GateId = z.infer<typeof GateIdSchema>;

export const CommandEvidenceSchema = z.object({
  name: z.string(),
  argv: z.array(z.string()),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().int().nonnegative(),
  timedOut: z.boolean(),
  stdoutTail: z.string(),
  stderrTail: z.string(),
  artifactPath: z.string().optional(),
  /** What the tests did, read from their report or their output. */
  tests: z
    .object({
      total: z.number().int(),
      passed: z.number().int(),
      failed: z.number().int(),
      skipped: z.number().int(),
      failures: z.array(z.string()),
    })
    .optional(),
  /** Changed lines the tests executed, of the changed lines the coverage report knows. */
  coverage: z.object({ covered: z.number().int(), total: z.number().int() }).optional(),
});
export type CommandEvidence = z.infer<typeof CommandEvidenceSchema>;

export const GateResultSchema = z.object({
  gate: GateIdSchema,
  status: GateStatusSchema,
  summary: z.string(),
  blocking: z.boolean(),
  /** The check is required but could not run: an infrastructure problem, not a defect to repair. */
  unavailable: z.boolean().optional(),
  evidence: z.array(CommandEvidenceSchema),
  /** The scanner findings that count and that nobody accepted. */
  findings: z.array(GateFindingSchema).optional(),
});
export type GateResult = z.infer<typeof GateResultSchema>;
