import { z } from 'zod';
import { IdSchema, ProviderIdSchema } from './common.js';
import { DocumentInputSchema, MAX_DOCUMENTS } from './maintenance.js';
import { ArchitectureRuleSchema, TestTypeSchema } from './quality.js';
import { PlanningModeSchema, TaskKindSchema } from './task.js';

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
  sources: z
    .array(z.string())
    .default([])
    .describe('where it comes from: S1, S2, … for a supplied document, or "idea"; empty when you derived it'),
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
/** Stands for the product's `outOfScope` list where requirement ids are listed. */
export const OUT_OF_SCOPE = 'out-of-scope';

export const RequirementsAnalysisSchema = z.object({
  verdict: z.enum(['sound', 'needs_revision']),
  summary: z.string(),
  findings: z.array(AnalysisFindingSchema),
  edgeCases: z.array(z.string()),
  decisions: z
    .array(
      z.object({
        id: z.string().describe('The number of the decision as given: D-1, D-2, …'),
        requirementIds: z
          .array(z.string())
          .describe(
            `Requirements whose statement or acceptance criteria carry it, or ${OUT_OF_SCOPE} when it leaves something out and the product's outOfScope says so; empty when nothing does`,
          ),
        note: z.string().describe('How they carry it, or what is missing'),
      }),
    )
    .default([])
    .describe('One entry for every numbered decision in the assignment; empty when there are none'),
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

/** Independent review of a design, by a provider that did not write it. */
export const DesignReviewSchema = z.object({
  verdict: z.enum(['sound', 'needs_revision']),
  summary: z.string(),
  findings: z.array(
    z.object({
      id: z.string().min(1).max(40),
      severity: z.enum(['blocking', 'major', 'minor']),
      area: z.enum(['coverage', 'simplicity', 'consistency', 'scope', 'contract', 'security', 'risk']),
      refs: z.array(z.string()).describe('task refs, decision or requirement ids, endpoints or entities'),
      description: z.string().min(1),
      suggestion: z.string(),
    }),
  ),
});
export type DesignReview = z.infer<typeof DesignReviewSchema>;

/** Roles an architect may assign to delivery tasks (specification roles do not implement). */
export const DeliveryRoleSchema = z.enum([
  'technical-lead',
  'backend-engineer',
  'frontend-engineer',
  'qa-engineer',
  'security-engineer',
  'technical-writer',
]);

const NameSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9 _.-]{0,79}$/);
const FieldSchema = z.object({
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,79}$/),
  type: z
    .enum([
      'string',
      'text',
      'integer',
      'number',
      'boolean',
      'date',
      'datetime',
      'uuid',
      'json',
      'enum',
      'array',
    ])
    .describe('array and enum: say of what in the description'),
  required: z.boolean(),
  description: z.string(),
});
export type DesignField = z.infer<typeof FieldSchema>;

export const ComponentSchema = z.object({
  name: NameSchema,
  responsibility: z.string().min(1),
  kind: z
    .enum(['person', 'external-system', 'application', 'service', 'module', 'database', 'queue', 'storage'])
    .default('module'),
  uses: z
    .array(z.object({ component: z.string().min(1), how: z.string().min(1).max(120) }))
    .default([])
    .describe('other components in this list that it calls or reads'),
});
export const EntitySchema = z.object({
  name: z
    .string()
    .regex(/^[A-Z][A-Za-z0-9]{0,59}$/)
    .describe('singular, PascalCase'),
  description: z.string().min(1),
  fields: z.array(FieldSchema).min(1),
  relations: z.array(
    z.object({
      to: z.string().min(1).describe('another entity'),
      kind: z.enum(['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many']),
      description: z.string().min(1).max(120),
    }),
  ),
  requirementIds: z.array(z.string()).min(1),
});
export type DesignEntity = z.infer<typeof EntitySchema>;
export const EndpointSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z
    .string()
    .regex(/^\/[^\s?#]*$/)
    .describe('e.g. /notes/{id}; path parameters in braces'),
  summary: z.string().min(1).max(200),
  access: z.string().min(1).describe('who may call it, e.g. public, signed-in, admin of the organization'),
  query: z.array(FieldSchema),
  requestBody: z.array(FieldSchema).describe('fields of the JSON body; empty when there is none'),
  responses: z
    .array(
      z.object({
        status: z.number().int().min(200).max(599),
        description: z.string().min(1),
        entity: z.string().describe('entity returned, or an empty string'),
        list: z.boolean().describe('true when it returns a list of that entity'),
      }),
    )
    .min(1),
  requirementIds: z.array(z.string()).min(1),
});
export type DesignEndpoint = z.infer<typeof EndpointSchema>;
export const ThreatSchema = z.object({
  id: z.string().regex(/^THR-\d{1,3}$/),
  threat: z.string().min(1),
  target: z.string().min(1).describe('component, endpoint or entity at risk'),
  mitigation: z.string().min(1),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
});

/** Parts of a design that must be there, or be declared not applicable with the reason. */
export const DESIGN_SECTIONS = [
  'dataModel',
  'api',
  'accessControl',
  'threats',
  'testing',
  'deployment',
] as const;
export type DesignSection = (typeof DESIGN_SECTIONS)[number];

export const EpicSchema = z.object({
  id: z.string().regex(/^EPIC-\d{1,3}$/),
  title: z.string().min(1).max(200),
  goal: z.string().min(1),
});
export const StorySchema = z.object({
  id: z.string().regex(/^US-\d{1,3}$/),
  epicId: z.string().describe('EPIC-n, or an empty string when the specification is too small for epics'),
  title: z.string().min(1).max(200),
  story: z.string().min(1).describe('As a …, I want …, so that …'),
  requirementIds: z.array(z.string()).min(1),
});
export type Story = z.infer<typeof StorySchema>;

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
  storyId: z.string().default('').describe('the user story it delivers'),
  complexity: z
    .object({
      size: z.enum(['small', 'medium', 'large']),
      reason: z.string().min(1),
      uncertainty: z.enum(['low', 'medium', 'high']),
    })
    .nullable()
    .default(null)
    .describe('relative size, never a duration'),
  requiredTests: z.array(TestTypeSchema).default([]).describe('kinds of test this task must add or update'),
  endpoints: z.array(z.string()).default([]).describe('endpoints it implements or calls, as "METHOD /path"'),
  entities: z.array(z.string()).default([]).describe('entities it creates or changes'),
});
export type PlannedTask = z.infer<typeof PlannedTaskSchema>;

/** Solution architect output. */
export const ArchitectureDesignSchema = z.object({
  summary: z.string().min(1),
  components: z.array(ComponentSchema),
  decisions: z.array(ArchitectureDecisionSchema),
  risks: z.array(z.string()),
  tasks: z.array(PlannedTaskSchema).min(1).max(50),
  // Added later: the defaults are for designs stored before. Providers are asked for every field.
  dataModel: z.array(EntitySchema).default([]),
  api: z.array(EndpointSchema).default([]),
  accessControl: z
    .string()
    .default('')
    .describe('how people and systems are identified, and what each may do; empty if not applicable'),
  threats: z.array(ThreatSchema).default([]),
  testing: z.string().default('').describe('what is tested at which level, and what is not'),
  deployment: z
    .string()
    .default('')
    .describe('where it runs, its configuration, and how a release is undone'),
  notApplicable: z
    .array(z.object({ section: z.enum(DESIGN_SECTIONS), reason: z.string().min(1) }))
    .default([])
    .describe('every section left empty above, and why this specification does not need it'),
  architectureRules: z
    .array(ArchitectureRuleSchema)
    .default([])
    .describe('import rules a program can check for TypeScript or JavaScript code; usually few or none'),
  epics: z.array(EpicSchema).default([]).describe('only when the stories form several larger goals'),
  stories: z.array(StorySchema).default([]),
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
  'design-review',
  'design-revision',
]);
export type SpecificationStage = z.infer<typeof SpecificationStageSchema>;

const Notes = z.array(z.string().trim().min(1).max(1_000)).max(50).default([]);
export const IntakeNotesSchema = z.object({ assumptions: Notes, constraints: Notes, openQuestions: Notes });
export type IntakeNotes = z.infer<typeof IntakeNotesSchema>;
export const IssueUrlSchema = z
  .string()
  .regex(
    /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+$/,
    'an address like https://github.com/owner/repo/issues/1',
  );

export const SpecificationCreateSchema = z
  .object({
    projectId: IdSchema,
    title: z.string().min(1).max(200),
    /** May be left out when documents or issues describe it. */
    idea: z.string().max(20_000).default('').describe('The business idea or problem, in plain words'),
    /** Markdown or plain text. Kept with its checksum; agents get it as untrusted data. */
    documents: z.array(DocumentInputSchema).max(MAX_DOCUMENTS).default([]),
    /** GitHub issues to start from, read once with the user's own login. */
    issues: z.array(IssueUrlSchema).max(5).default([]),
    /** What the requester already knows. */
    intake: IntakeNotesSchema.optional(),
    /** Writes the specification and the design (default: the implementer preference, Claude Code first). */
    authorProvider: ProviderIdSchema.optional(),
    /** Critiques it independently (default: the reviewer preference, Codex first, never the author when another is healthy). */
    criticProvider: ProviderIdSchema.optional(),
    /** A second provider reviews the design. auto: only when the plan is more than a few tasks. */
    designReview: z.enum(['auto', 'always', 'never']).default('auto'),
  })
  .refine((s) => s.idea.trim() || s.documents.length || s.issues.length, {
    message: 'describe the idea, or give a document or an issue that does',
    path: ['idea'],
  });
export type SpecificationCreate = z.infer<typeof SpecificationCreateSchema>;

export const SpecificationDecisionSchema = z.object({ note: z.string().max(2000).optional() });

/** Approving names the edit being approved, so nobody approves text they have not seen. */
export const SpecificationApprovalSchema = SpecificationDecisionSchema.extend({
  revision: z.number().int().nonnegative().optional(),
  /** How its tasks are planned. The policy can require more for a task. */
  planning: PlanningModeSchema.default('auto'),
});

/** A person's answer to one of the specification's open questions. */
export const OpenQuestionAnswerSchema = z.object({
  question: z.string().min(1),
  answer: z.string().trim().min(1).max(4000),
});
export type OpenQuestionAnswer = z.infer<typeof OpenQuestionAnswerSchema>;

/** Something a person settled about a specification. It outlives the run it was made in. */
export interface OwnerDecision {
  id: string;
  /** constraint: given with the idea. answer: to an open question. note: given with a rerun. */
  kind: 'constraint' | 'answer' | 'note';
  text: string;
  /** The question an answer belongs to. */
  question?: string;
  by: string;
  at: string;
  run: number;
}

/** Whether the requirements carry a decision, as the analyst found it. */
export interface DecisionCoverage extends OwnerDecision {
  /** unchecked: no analysis has seen it yet, or it changed since. */
  status: 'covered' | 'uncovered' | 'unchecked';
  requirementIds: string[];
  analystNote: string;
}

/** Changes a person makes while the specification waits for review. Both documents are sent whole. */
export const SpecificationEditInputSchema = z.object({
  /** The specification's revision this edit starts from. An edit of an older one is refused. */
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
  area: 'product' | 'requirement' | 'design' | 'decision' | 'task' | 'story' | 'answer';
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
    | 'invalid-task'
    | 'missing-section'
    | 'contract'
    | 'backlog';
  message: string;
}
