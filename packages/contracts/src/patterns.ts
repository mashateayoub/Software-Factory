import { z } from 'zod';

/* Problems that come back across tasks (#24). The factory writes every title and summary itself; text from
   agents and repositories never becomes part of them. */

export const DETECTORS = [
  'recurring-cause',
  'repair-loop',
  'severity-drift',
  'missing-context',
  'task-too-large',
  'silent-gate',
  'weak-provider',
] as const;
export const DetectorSchema = z.enum(DETECTORS);
export type Detector = z.infer<typeof DetectorSchema>;

export const PatternSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  detector: DetectorSchema,
  /** The same problem found again has the same signature and updates the same record. */
  signature: z.string(),
  title: z.string(),
  summary: z.string(),
  taskIds: z.array(z.string()),
  size: z.object({
    tasks: z.number().int(),
    executions: z.number().int(),
    /** What providers reported; Codex reports tokens only. */
    costUsd: z.number().nullable(),
    tokens: z.number().int(),
    /** From the first execution of each task to its last event, added up. */
    elapsedMs: z.number().int(),
  }),
  confidence: z.enum(['low', 'medium', 'high']),
  status: z.enum(['open', 'dismissed']),
  dismissedBy: z.string().nullable(),
  dismissReason: z.string().nullable(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
});
export type Pattern = z.infer<typeof PatternSchema>;

export const PatternAnalysisSchema = z
  .object({
    project: z.string().min(1).optional(),
    /** Only tasks created in this many days; default: all. */
    days: z.coerce.number().int().min(1).max(3650).optional(),
  })
  .strict();
export type PatternAnalysis = z.infer<typeof PatternAnalysisSchema>;

export const PatternDismissSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
