import { z } from 'zod';
import { AgentRoleSchema, IdSchema, ProviderIdSchema, RiskLevelSchema } from './common.js';

export const TASK_STATES = [
  'DRAFT',
  'SPECIFIED',
  'PLANNED',
  'READY',
  'ASSIGNED',
  'EXECUTING',
  'VALIDATING',
  'REVIEWING',
  'REWORK_REQUIRED',
  'APPROVAL_PENDING',
  'APPROVED',
  'MERGING',
  'MERGED',
  'COMPLETED',
  'BLOCKED',
  'FAILED',
  'CANCELLED',
  'PAUSED',
  'TIMED_OUT',
  'BUDGET_EXHAUSTED',
  'POLICY_VIOLATION',
  'MERGE_CONFLICT',
] as const;
export const TaskStateSchema = z.enum(TASK_STATES);
export type TaskState = z.infer<typeof TaskStateSchema>;

export const TaskKindSchema = z.enum(['feature', 'fix', 'refactor', 'security', 'docs', 'test']);
export type TaskKind = z.infer<typeof TaskKindSchema>;

/** A shell-free command: argv[0] is the executable. */
export const CommandSpecSchema = z.object({
  name: z.string().min(1),
  argv: z.array(z.string()).min(1),
  timeoutMs: z.number().int().positive().default(300_000),
});
export type CommandSpec = z.infer<typeof CommandSpecSchema>;

export const IntegrationSchema = z
  .object({
    /** local-merge: the factory merges into the local default branch. pull-request: it pushes the branch and opens a PR; a human merges on the host. */
    mode: z.enum(['local-merge', 'pull-request']).default('local-merge'),
    remote: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,100}$/)
      .default('origin'),
    draft: z.boolean().default(true),
  })
  .default({ mode: 'local-merge', remote: 'origin', draft: true });
export type Integration = z.infer<typeof IntegrationSchema>;

/**
 * Planning before implementation. auto: dual independent planning for high/critical risk, none otherwise.
 * single: the implementer plans first. dual: implementer and reviewer providers plan independently.
 */
export const PlanningModeSchema = z.enum(['auto', 'none', 'single', 'dual']);
export type PlanningMode = z.infer<typeof PlanningModeSchema>;

export const SchedulingSchema = z
  .object({
    /** Start READY tasks automatically (including dependents released when prerequisites complete). */
    autoRun: z.boolean().default(false),
  })
  .default({ autoRun: false });
export type Scheduling = z.infer<typeof SchedulingSchema>;

/** Project ceilings on reported provider usage; new executions stop once one is reached. */
export const BudgetSchema = z
  .object({
    usd: z.number().positive().optional(),
    tokens: z.number().int().positive().optional(),
  })
  .default({});
export type Budget = z.infer<typeof BudgetSchema>;

export const ProjectCreateSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(10_000).default(''),
  repositoryPath: z.string().min(1).describe('Absolute path to a local git repository the factory may use'),
  defaultBranch: z.string().min(1).default('main'),
  gates: z
    .array(CommandSpecSchema.extend({ gate: z.enum(['C', 'D']) }))
    .default([])
    .describe('Deterministic quality-gate commands run in each task worktree'),
  integration: IntegrationSchema.describe('How approved work reaches the default branch'),
  scheduling: SchedulingSchema,
  budget: BudgetSchema,
});

export const ProjectUpdateSchema = z
  .object({ scheduling: SchedulingSchema.optional(), budget: BudgetSchema.optional() })
  .refine((v) => v.scheduling !== undefined || v.budget !== undefined, 'nothing to update');
export type ProjectUpdate = z.infer<typeof ProjectUpdateSchema>;
export type ProjectCreate = z.infer<typeof ProjectCreateSchema>;

export const TaskCreateSchema = z.object({
  projectId: IdSchema,
  key: z
    .string()
    .regex(/^TASK-\d{3,6}$/)
    .optional()
    .describe('Human-readable key; generated when omitted'),
  kind: TaskKindSchema.default('feature'),
  title: z.string().min(1).max(200),
  objective: z.string().min(1),
  description: z.string().default(''),
  acceptanceCriteria: z.array(z.string().min(1)).min(1),
  allowedPaths: z.array(z.string().min(1)).min(1).describe('Glob patterns of files the task may modify'),
  requiredTests: z.array(z.string()).default([]),
  role: AgentRoleSchema.default('backend-engineer'),
  risk: RiskLevelSchema.optional().describe('Override; otherwise classified automatically'),
  implementerProvider: ProviderIdSchema.optional(),
  reviewerProvider: ProviderIdSchema.optional(),
  dependsOn: z.array(IdSchema).default([]),
  planning: PlanningModeSchema.default('auto'),
});
export type TaskCreate = z.infer<typeof TaskCreateSchema>;

/**
 * Several tasks created at once (e.g. an epic decomposition). `ref` names a task inside the graph;
 * `dependsOn` lists refs from the same graph or ids of existing tasks in the project.
 */
export const TaskGraphCreateSchema = z.object({
  tasks: z
    .array(
      TaskCreateSchema.omit({ projectId: true, dependsOn: true }).extend({
        ref: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
        dependsOn: z.array(z.string().min(1)).default([]),
      }),
    )
    .min(1)
    .max(200),
});
export type TaskGraphCreate = z.infer<typeof TaskGraphCreateSchema>;
