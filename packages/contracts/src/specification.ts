import { z } from 'zod';
import { IdSchema, ProviderIdSchema } from './common.js';
import { TaskKindSchema } from './task.js';

/*
 * Specification-driven delivery (M8): an idea becomes a product specification (product manager),
 * is critiqued independently (business analyst, on another provider), becomes decisions and a task
 * graph (solution architect), is validated deterministically, and reaches the scheduler only after
 * a human approves it.
 *
 * The agent output schemas below are sent to providers as strict JSON Schema: every field is
 * required (use empty arrays or strings for "none"), so none of them is optional.
 */

export const RequirementIdSchema = z.string().regex(/^(FR|NFR)-\d{1,3}$/);

export const RequirementSchema = z.object({
  id: RequirementIdSchema.describe('FR-n for functional, NFR-n for non-functional requirements'),
  kind: z.enum(['functional', 'non-functional']),
  statement: z.string().min(1),
  priority: z.enum(['must', 'should', 'could']),
  acceptanceCriteria: z.array(z.string().min(1)).min(1),
  rationale: z.string(),
});
export type Requirement = z.infer<typeof RequirementSchema>;

/** Product manager output. */
export const ProductSpecSchema = z.object({
  title: z.string().min(1).max(200),
  problem: z.string().min(1),
  vision: z.string().min(1),
  targetUsers: z.array(z.string().min(1)).min(1),
  requirements: z.array(RequirementSchema).min(1).max(100),
  successMetrics: z.array(z.string().min(1)),
  assumptions: z.array(z.string()),
  outOfScope: z.array(z.string()),
  openQuestions: z.array(z.string()),
});
export type ProductSpec = z.infer<typeof ProductSpecSchema>;

export const AnalysisFindingSchema = z.object({
  id: z.string().min(1).max(40),
  kind: z.enum(['ambiguity', 'conflict', 'missing', 'edge-case', 'infeasible', 'untestable']),
  severity: z.enum(['blocking', 'major', 'minor']),
  requirementIds: z.array(z.string()),
  description: z.string().min(1),
  suggestion: z.string(),
});
export type AnalysisFinding = z.infer<typeof AnalysisFindingSchema>;

/** Business analyst output: an independent critique of the product specification. */
export const RequirementsAnalysisSchema = z.object({
  verdict: z.enum(['sound', 'needs_revision']),
  summary: z.string(),
  findings: z.array(AnalysisFindingSchema),
  edgeCases: z.array(z.string()),
});
export type RequirementsAnalysis = z.infer<typeof RequirementsAnalysisSchema>;

export const ArchitectureDecisionSchema = z.object({
  id: z.string().regex(/^ADR-\d{1,3}$/),
  title: z.string().min(1).max(200),
  context: z.string().min(1),
  decision: z.string().min(1),
  consequences: z.string().min(1),
  alternatives: z.array(z.string()),
});
export type ArchitectureDecision = z.infer<typeof ArchitectureDecisionSchema>;

/** Roles an architect may assign to delivery tasks (specification roles do not implement). */
export const DeliveryRoleSchema = z.enum([
  'technical-lead',
  'backend-engineer',
  'frontend-engineer',
  'qa-engineer',
  'security-engineer',
  'technical-writer',
]);

export const PlannedTaskSchema = z.object({
  ref: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
  title: z.string().min(1).max(200),
  kind: TaskKindSchema,
  role: DeliveryRoleSchema,
  objective: z.string().min(1),
  acceptanceCriteria: z.array(z.string().min(1)).min(1),
  allowedPaths: z.array(z.string().min(1)).min(1).describe('Repository-relative glob patterns'),
  dependsOn: z.array(z.string()).describe('refs of other tasks in this plan'),
  requirementIds: z.array(z.string()).min(1).describe('requirements this task implements'),
});
export type PlannedTask = z.infer<typeof PlannedTaskSchema>;

/** Solution architect output. */
export const ArchitectureDesignSchema = z.object({
  summary: z.string().min(1),
  components: z.array(z.object({ name: z.string().min(1), responsibility: z.string().min(1) })),
  decisions: z.array(ArchitectureDecisionSchema),
  risks: z.array(z.string()),
  tasks: z.array(PlannedTaskSchema).min(1).max(50),
});
export type ArchitectureDesign = z.infer<typeof ArchitectureDesignSchema>;

export const SPECIFICATION_STATES = [
  'DRAFTING',
  'REVIEW_PENDING',
  'APPROVED',
  'REJECTED',
  'FAILED',
  'CANCELLED',
] as const;
export const SpecificationStateSchema = z.enum(SPECIFICATION_STATES);
export type SpecificationState = z.infer<typeof SpecificationStateSchema>;

export const SpecificationStageSchema = z.enum([
  'product',
  'analysis',
  'revision',
  're-analysis',
  'architecture',
  'architecture-repair',
]);
export type SpecificationStage = z.infer<typeof SpecificationStageSchema>;

export const SpecificationCreateSchema = z.object({
  projectId: IdSchema,
  title: z.string().min(1).max(200),
  idea: z.string().min(1).max(20_000).describe('The business idea or problem, in plain words'),
  /** Writes the specification and the design (default: the implementer preference, Claude Code first). */
  authorProvider: ProviderIdSchema.optional(),
  /** Critiques it independently (default: the reviewer preference, Codex first, never the author when another is healthy). */
  criticProvider: ProviderIdSchema.optional(),
});
export type SpecificationCreate = z.infer<typeof SpecificationCreateSchema>;

export const SpecificationDecisionSchema = z.object({ note: z.string().max(2000).optional() });

/** Approving names the edit being approved, so nobody approves text they have not seen. */
export const SpecificationApprovalSchema = SpecificationDecisionSchema.extend({
  revision: z.number().int().nonnegative().optional(),
});

/** A person's answer to one of the specification's open questions. */
export const OpenQuestionAnswerSchema = z.object({
  question: z.string().min(1),
  answer: z.string().trim().min(1).max(4000),
});
export type OpenQuestionAnswer = z.infer<typeof OpenQuestionAnswerSchema>;

/** Changes a person makes while the specification waits for review. Both documents are sent whole. */
export const SpecificationEditInputSchema = z.object({
  /** The revision this edit starts from: 0 for the agents' version. An edit of an older one is refused. */
  revision: z.number().int().nonnegative(),
  product: ProductSpecSchema,
  design: ArchitectureDesignSchema,
  answers: z.array(OpenQuestionAnswerSchema).max(100).default([]),
});

/** The edited version. The agents' own output stays untouched in the stages. */
export interface SpecificationEdit {
  product: ProductSpec;
  design: ArchitectureDesign;
  answers: OpenQuestionAnswer[];
  editedBy: string;
  editedAt: string;
}

/** The analyst's optional check of an edited version. It applies to that revision only. */
export interface SpecificationCheck {
  revision: number;
  status: 'queued' | 'done' | 'failed';
  provider?: string;
  executionId?: string;
  output?: RequirementsAnalysis;
  reason?: string;
}

export interface SpecificationChange {
  area: 'product' | 'requirement' | 'design' | 'decision' | 'task' | 'answer';
  /** Requirement id, task ref, decision id or question; empty for the documents themselves. */
  id: string;
  /** null when the whole item was added or removed. */
  field: string | null;
  from: unknown;
  to: unknown;
}

/** A problem found by the deterministic validation of an architect's plan. */
export interface PlanIssue {
  code:
    | 'graph'
    | 'unknown-requirement'
    | 'uncovered-requirement'
    | 'unsafe-path'
    | 'duplicate-id'
    | 'invalid-task';
  message: string;
}
