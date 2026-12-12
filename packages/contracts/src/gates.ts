import { z } from 'zod';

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
});
export type GateResult = z.infer<typeof GateResultSchema>;
