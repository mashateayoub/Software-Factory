import { z } from 'zod';
import { AgentRoleSchema, IdSchema, ProviderIdSchema, UsageSchema, type ProviderId } from './common.js';

export const ExecutionModeSchema = z.enum([
  'implement',
  'review',
  'plan',
  'verify',
  'specify',
  /** Read-only work on recorded facts, without a repository. */
  'analyze',
]);
export type ExecutionMode = z.infer<typeof ExecutionModeSchema>;

export const ExecutionPolicySchema = z.object({
  /** Reviewers and planners run read-only. */
  sandbox: z.enum(['read-only', 'workspace-write']),
  networkAccess: z.boolean().default(false),
  autonomyLevel: z.number().int().min(0).max(4).default(2),
  /** Folders the agent must not read, such as where a benchmark keeps its answers. */
  deniedPaths: z.array(z.string().min(1)).optional(),
});
export type ExecutionPolicy = z.infer<typeof ExecutionPolicySchema>;

export const ContextItemSchema = z.object({
  kind: z.enum([
    'requirement',
    'architecture',
    'contract',
    'code',
    'test-evidence',
    'review-findings',
    'diff',
    'plan',
    'knowledge',
    'other',
  ]),
  title: z.string(),
  content: z.string(),
  /** Untrusted content is quoted as data inside prompts and never treated as instructions. */
  trusted: z.boolean(),
  provenance: z.string(),
});
export type ContextItem = z.infer<typeof ContextItemSchema>;

export const AgentExecutionRequestSchema = z.object({
  projectId: IdSchema,
  /** The task this execution works on; absent for specification work, which belongs to a specification. */
  taskId: IdSchema.optional(),
  specificationId: IdSchema.optional(),
  executionId: IdSchema,
  correlationId: IdSchema,
  mode: ExecutionModeSchema,
  role: AgentRoleSchema,
  model: z.string().optional(),
  /** Reasoning effort, in the provider's own vocabulary (validated when the factory starts). */
  effort: z.string().optional(),
  /** Factory policy, fixed in code. */
  systemInstructions: z.string(),
  /** What this kind of execution is asked to do, rendered from versioned templates. */
  modeInstructions: z.string().min(1),
  taskSpecification: z.string(),
  acceptanceCriteria: z.array(z.string()),
  context: z.array(ContextItemSchema).default([]),
  workspacePath: z.string().min(1),
  allowedTools: z.array(z.string()).default([]),
  deniedTools: z.array(z.string()).default([]),
  policy: ExecutionPolicySchema,
  timeoutMs: z.number().int().positive(),
  maxIterations: z.number().int().positive().optional(),
  maxBudgetUsd: z.number().positive().optional(),
  /** JSON Schema the final structured output must satisfy. */
  outputSchema: z.record(z.string(), z.unknown()).optional(),
});
export type AgentExecutionRequest = z.infer<typeof AgentExecutionRequestSchema>;

const base = {
  executionId: IdSchema,
  at: z.string(),
};

export const AgentExecutionEventSchema = z.discriminatedUnion('type', [
  z.object({
    ...base,
    type: z.literal('started'),
    provider: ProviderIdSchema,
    providerVersion: z.string().optional(),
    sessionId: z.string().optional(),
  }),
  z.object({ ...base, type: z.literal('message'), text: z.string() }),
  z.object({
    ...base,
    type: z.literal('tool_call'),
    tool: z.string(),
    input: z.string().optional(),
    status: z.enum(['started', 'completed', 'failed']).optional(),
  }),
  z.object({
    ...base,
    type: z.literal('command'),
    command: z.string(),
    exitCode: z.number().int().nullable().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('file_change'),
    path: z.string(),
    change: z.enum(['created', 'modified', 'deleted']),
  }),
  z.object({ ...base, type: z.literal('usage'), usage: UsageSchema }),
  z.object({
    ...base,
    type: z.literal('log'),
    level: z.enum(['debug', 'info', 'warn', 'error']),
    text: z.string(),
  }),
  z.object({ ...base, type: z.literal('completed'), result: z.lazy(() => AgentExecutionResultSchema) }),
]);
export type AgentExecutionEvent = z.infer<typeof AgentExecutionEventSchema>;

export const ExecutionStatusSchema = z.enum([
  'succeeded',
  'failed',
  'cancelled',
  'timed_out',
  'budget_exhausted',
]);
export type ExecutionStatus = z.infer<typeof ExecutionStatusSchema>;

export const NormalizedErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  retryable: z.boolean(),
  /** When a usage limit ends, if the provider said so (ISO time). */
  retryAt: z.string().optional(),
});

/** Work that waits for a provider's usage limit. It continues by itself from its last checkpoint. */
export interface Waiting {
  provider: ProviderId;
  /** ISO time of the next try. */
  until: string;
  /** What the provider said. */
  reason: string;
  /** Tries in a row for which the provider gave no usable time. */
  blind: number;
}

export const AgentExecutionResultSchema = z.object({
  status: ExecutionStatusSchema,
  summary: z.string(),
  filesCreated: z.array(z.string()).default([]),
  filesModified: z.array(z.string()).default([]),
  filesDeleted: z.array(z.string()).default([]),
  commandsExecuted: z.array(z.string()).default([]),
  /** Raw structured output returned by the provider (validated by the caller against its schema). */
  structuredOutput: z.unknown().optional(),
  remainingIssues: z.array(z.string()).default([]),
  providerMetadata: z.record(z.string(), z.unknown()).default({}),
  usage: UsageSchema,
  error: NormalizedErrorSchema.optional(),
});
export type AgentExecutionResult = z.infer<typeof AgentExecutionResultSchema>;

/** What implementers are asked to return as their final structured message. */
/** Structured output of a read-only planning execution. */
export const ImplementationPlanSchema = z.object({
  summary: z.string(),
  steps: z.array(z.object({ description: z.string(), files: z.array(z.string()) })).min(1),
  filesToChange: z.array(z.string()),
  testStrategy: z.string(),
  risks: z.array(z.string()),
  openQuestions: z.array(z.string()),
});
export type ImplementationPlan = z.infer<typeof ImplementationPlanSchema>;

export const ImplementationReportSchema = z.object({
  summary: z.string(),
  testsAddedOrUpdated: z.array(z.string()),
  /** Checked against the repository before it is shown: a test that does not exist proves nothing. */
  criteriaTests: z
    .array(
      z.object({
        criterion: z.number().int().min(1).describe('number of the acceptance criterion'),
        tests: z.array(z.string()).describe('names of the tests that check it, exactly as in the test files'),
      }),
    )
    .default([])
    .describe('which tests check each acceptance criterion; leave out a criterion no test checks'),
  rootCause: z.string().default('').describe('bug fixes only: why the bug happened; empty for other work'),
  remainingIssues: z.array(z.string()),
});
export type ImplementationReport = z.infer<typeof ImplementationReportSchema>;
