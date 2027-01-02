import { z } from 'zod';
import { MetricIdSchema } from './metrics.js';

/*
 * Proposed changes to how the factory works (#25). A proposal changes one versioned template: a prompt an
 * agent is given, or a rule the orchestrator follows. Gates, budgets, approval rules, autonomy, policies and
 * the benchmark are not templates and cannot be proposed (ADR 0034).
 */

export const PROPOSAL_STATES = [
  'draft',
  'experiment',
  'evaluated',
  'approved',
  'rejected',
  'promoted',
  'rolled_back',
] as const;
export const ProposalStateSchema = z.enum(PROPOSAL_STATES);
export type ProposalState = z.infer<typeof ProposalStateSchema>;

const ImplementerSchema = z.enum(['codex', 'claude-code']);

/** The rules a proposal may change, each with everything it may say. Unknown keys are refused. */
export const RULE_SCHEMAS = {
  'rule.context': z.strictObject({ budgetChars: z.number().int().min(4_000).max(40_000) }),
  'rule.planning': z.strictObject({ dualFrom: z.enum(['medium', 'high', 'critical']) }),
  'rule.routing': z.strictObject({
    /** Which provider is tried first to implement a kind of task. */
    prefer: z.record(z.string(), z.array(ImplementerSchema).min(1)),
  }),
} as const;
export type RuleName = keyof typeof RULE_SCHEMAS;
export type Rule<N extends RuleName> = z.infer<(typeof RULE_SCHEMAS)[N]>;

export const ExpectedMoveSchema = z.strictObject({
  direction: z.enum(['increase', 'decrease']),
  /** In the metric's own unit; a rate is a fraction of 1. */
  by: z.number().positive(),
});

/** What a person or an agent writes. Only `hypothesis`, `metric`, `expected` and `rollback` may wait. */
export const ProposalCreateSchema = z.strictObject({
  target: z.string().min(1).max(100),
  content: z.string().min(1).max(20_000),
  title: z.string().min(1).max(200),
  patternId: z.string().optional(),
  hypothesis: z.string().max(2_000).default(''),
  metric: MetricIdSchema.optional(),
  expected: ExpectedMoveSchema.optional(),
  risks: z.string().max(2_000).default(''),
  rollback: z.string().max(2_000).default(''),
});
export type ProposalCreate = z.input<typeof ProposalCreateSchema>;

/** What an agent returns when asked to draft a proposal. */
export const ProposalDraftSchema = z.strictObject({
  title: z.string(),
  content: z.string(),
  hypothesis: z.string(),
  metric: MetricIdSchema,
  direction: z.enum(['increase', 'decrease']),
  by: z.number(),
  risks: z.string(),
  rollback: z.string(),
});

export const ProposalDraftRequestSchema = z.strictObject({ patternId: z.string(), target: z.string() });

/** An edit changes only what it names: the creation defaults would blank the rest. */
export const ProposalEditSchema = ProposalCreateSchema.omit({ target: true })
  .extend({
    hypothesis: z.string().max(2_000),
    risks: z.string().max(2_000),
    rollback: z.string().max(2_000),
  })
  .partial();

export const ProposalRejectSchema = z.strictObject({ reason: z.string().min(1).max(2_000) });

export const ProposalSchema = z.object({
  id: z.string(),
  target: z.string(),
  title: z.string(),
  /** The version the change was written against, and its exact text. */
  baseVersion: z.number().int(),
  baseContent: z.string(),
  content: z.string(),
  checksum: z.string(),
  patternId: z.string().nullable(),
  hypothesis: z.string(),
  metric: MetricIdSchema.nullable(),
  expected: ExpectedMoveSchema.nullable(),
  risks: z.string(),
  rollback: z.string(),
  /** A person's name, or `agent:<provider>`. */
  author: z.string(),
  state: ProposalStateSchema,
  /** A person's approval, bound to the exact text and the experiment they saw (#27). */
  approval: z
    .object({ by: z.string(), at: z.string(), checksum: z.string(), experimentId: z.string() })
    .nullable(),
  /** Why it was rejected or rolled back. */
  stateReason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

/** Proof that a template version from outside the repository went through evaluation and a person (#27). */
export const PromotionSchema = z.object({
  id: z.string(),
  template: z.string(),
  version: z.number().int(),
  checksum: z.string(),
  proposalId: z.string(),
  experimentId: z.string(),
  promotedBy: z.string(),
  promotedAt: z.string(),
  rolledBackAt: z.string().nullable(),
});
export type Promotion = z.infer<typeof PromotionSchema>;
