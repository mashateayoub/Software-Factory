import { z } from 'zod';
import { ExperimentSpecSchema, SuccessRuleSchema } from './experiments.js';
import { ProviderIdSchema, UsageSchema } from './common.js';
import { CaseSplitSchema } from './evaluation.js';
import { ExecutionModeSchema } from './execution.js';
import { PromptRefSchema } from './prompts.js';
import { FindingVerdictSchema, ReviewFindingSchema } from './review.js';

/* Benchmark runs (ADR 0031): what is run, within which limits, and the evidence each attempt leaves. */

/** One configuration under test. */
export const EvaluationVariantSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,29}$/),
  implementer: ProviderIdSchema,
  /** Default: the other of Codex and Claude Code; the mock reviews its own work. */
  reviewer: ProviderIdSchema.optional(),
  /** `before-adr-0017` leaves out the severity rubric and the earlier reviews, to measure what they changed. */
  reviewRules: z.enum(['current', 'before-adr-0017']).optional(),
  /** Model and effort for every execution of each provider in this variant. */
  models: z
    .partialRecord(
      z.enum(['codex', 'claude-code']),
      z.object({
        model: z.string().min(1).max(100).optional(),
        effort: z.string().min(1).max(20).optional(),
      }),
    )
    .default({}),
});
export type EvaluationVariant = z.infer<typeof EvaluationVariantSchema>;

/** Every limit is required: a run without a budget does not start. It stops at whichever is reached first. */
export const EvaluationBudgetSchema = z.object({
  /** Money the providers report. Codex reports none, so only its tokens limit it. */
  usd: z.number().positive().max(1_000),
  /** Input plus output tokens, for each provider that runs. */
  tokens: z.partialRecord(ProviderIdSchema, z.number().int().positive()),
  executions: z.number().int().positive().max(10_000),
  minutes: z.number().int().positive().max(10_080),
});
export type EvaluationBudget = z.infer<typeof EvaluationBudgetSchema>;

export const EvaluationRunRequestSchema = z
  .object({
    /** Set by the experiment service only: a run that compares a candidate text with the baseline. */
    experiment: ExperimentSpecSchema.optional(),
    dataset: z.string().min(1),
    version: z.string().min(1),
    /** Only these cases; default: all of the split. */
    cases: z.array(z.string().min(1)).min(1).max(500).optional(),
    split: CaseSplitSchema.optional(),
    variants: z.array(EvaluationVariantSchema).min(1).max(4),
    repetitions: z.number().int().min(1).max(10).default(1),
    budget: EvaluationBudgetSchema,
    /** Also ask this provider the case's rubric questions. Reported apart; never part of the score. */
    judge: ProviderIdSchema.optional(),
  })
  .superRefine((r, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (new Set(r.variants.map((v) => v.name)).size !== r.variants.length) issue('variant names must differ');
    for (const p of providersOf(r.variants, r.judge))
      if (r.budget.tokens[p] === undefined) issue(`a token limit for ${p} is required`);
  });
export type EvaluationRunRequest = z.infer<typeof EvaluationRunRequestSchema>;

export const reviewerOf = (v: Pick<EvaluationVariant, 'implementer' | 'reviewer'>) =>
  v.reviewer ??
  (v.implementer === 'codex' ? 'claude-code' : v.implementer === 'claude-code' ? 'codex' : 'mock');

export const providersOf = (
  variants: readonly EvaluationVariant[],
  judge?: z.infer<typeof ProviderIdSchema>,
) => [...new Set([...variants.flatMap((v) => [v.implementer, reviewerOf(v)]), ...(judge ? [judge] : [])])];

export const EvaluationRunStatusSchema = z.enum([
  'queued',
  'running',
  /** Waiting for a provider's usage limit to reset. */
  'paused',
  'completed',
  /** A limit was reached: the report covers what was done. */
  'stopped',
  'cancelled',
  'failed',
]);
export type EvaluationRunStatus = z.infer<typeof EvaluationRunStatusSchema>;

/** A try that could not be scored. It says nothing about the configuration. */
export const UnscoredTrySchema = z.object({
  at: z.string(),
  reason: z.enum(['interrupted', 'rate-limited', 'infrastructure', 'budget', 'contaminated', 'cancelled']),
  detail: z.string(),
});
export type UnscoredTry = z.infer<typeof UnscoredTrySchema>;

export const ExecutionEvidenceSchema = z.object({
  id: z.string(),
  provider: ProviderIdSchema,
  providerVersion: z.string().nullable(),
  mode: ExecutionModeSchema,
  status: z.string(),
  usage: UsageSchema,
  model: z.string().nullable(),
  effort: z.string().nullable(),
  prompts: z.array(PromptRefSchema).default([]),
  eventsArtifact: z.string().nullable(),
});
export type ExecutionEvidence = z.infer<typeof ExecutionEvidenceSchema>;

/** Everything a score is computed from. Stored once; scores are never stored (they are derived). */
export const AttemptEvidenceSchema = z.object({
  /** The task's state when the factory stopped working on it. */
  finalState: z.string(),
  stateReason: z.string().nullable(),
  hidden: z.array(
    z.object({ name: z.string(), passed: z.boolean(), criteria: z.array(z.number()), detail: z.string() }),
  ),
  /** The project's checks after the last implementation. */
  gates: z.array(z.object({ gate: z.string(), name: z.string(), passed: z.boolean(), summary: z.string() })),
  filesChanged: z.array(z.string()),
  outsideScope: z.array(z.string()),
  repairCycles: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  reviews: z.array(
    z.object({
      provider: ProviderIdSchema,
      verdict: z.string(),
      findings: z.array(ReviewFindingSchema),
      verification: z.array(z.object({ findingId: z.string(), verdict: FindingVerdictSchema })).default([]),
    }),
  ),
  /** Findings an independent verification rejected. */
  rejectedFindings: z.number().int().nonnegative().default(0),
  /** What the agents said is open: blocked reason, remaining issues, summaries. */
  reports: z.array(z.string()),
  executions: z.array(ExecutionEvidenceSchema),
  diffArtifact: z.string().nullable(),
  /** AI judgement on the case's rubric. Never part of the score. */
  subjective: z
    .object({
      judge: ProviderIdSchema,
      answers: z.array(
        z.object({ id: z.string(), answer: z.enum(['yes', 'no', 'unclear']), why: z.string() }),
      ),
    })
    .nullable()
    .default(null),
});
export type AttemptEvidence = z.infer<typeof AttemptEvidenceSchema>;

export const RubricAnswersSchema = z.object({
  answers: z.array(z.object({ id: z.string(), answer: z.enum(['yes', 'no', 'unclear']), why: z.string() })),
});

/** What starting an experiment on a proposal takes. Both variants get the same providers and models. */
export const ExperimentStartSchema = z.strictObject({
  split: z.enum(['dev', 'held-out']),
  dataset: z.string().min(1),
  version: z.string().min(1),
  cases: z.array(z.string().min(1)).min(1).max(500).optional(),
  implementer: ProviderIdSchema,
  reviewer: ProviderIdSchema,
  models: EvaluationVariantSchema.shape.models,
  repetitions: z.number().int().min(1).max(10).default(1),
  budget: EvaluationBudgetSchema,
  rule: SuccessRuleSchema.prefault({}),
});
