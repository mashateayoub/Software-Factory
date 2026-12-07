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

export const ProjectCreateSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(10_000).default(''),
  repositoryPath: z.string().min(1).describe('Absolute path to a local git repository the factory may use'),
  defaultBranch: z.string().min(1).default('main'),
  gates: z
    .array(CommandSpecSchema.extend({ gate: z.enum(['C', 'D']) }))
    .default([])
    .describe('Deterministic quality-gate commands run in each task worktree'),
});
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
});
export type TaskCreate = z.infer<typeof TaskCreateSchema>;
