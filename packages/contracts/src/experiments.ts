import { z } from 'zod';

/*
 * Controlled experiments and promotion (#26, #27, ADR 0035). An experiment is a benchmark run of two
 * variants that differ in one template text, judged by a rule that is fixed before it starts.
 */

export const EXPERIMENT_METRICS = ['pass_rate', 'repair_cycles', 'executions', 'cost'] as const;

export const SuccessRuleSchema = z.strictObject({
  metric: z.enum(EXPERIMENT_METRICS).default('pass_rate'),
  /** The smallest improvement worth having: a fraction of 1 for pass_rate, else per attempt. */
  minImprovement: z.number().nonnegative().default(0.1),
  /** How much more the candidate may cost per attempt, as a fraction of the baseline. */
  maxCostIncrease: z.number().nonnegative().default(0.25),
});
export type SuccessRule = z.infer<typeof SuccessRuleSchema>;

export const ExperimentSpecSchema = z.strictObject({
  proposalId: z.string(),
  template: z.string(),
  baseContent: z.string(),
  baseChecksum: z.string(),
  content: z.string(),
  checksum: z.string(),
  rule: SuccessRuleSchema,
  /** `dev` while working on a proposal; `held-out` once, for the decision. */
  split: z.enum(['dev', 'held-out']),
});
export type ExperimentSpec = z.infer<typeof ExperimentSpecSchema>;

/** Names of the two variants of every experiment. */
export const BASELINE = 'baseline';
export const CANDIDATE = 'candidate';
