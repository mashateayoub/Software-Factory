import { z } from 'zod';
import { AgentRoleSchema, ProviderIdSchema, RiskLevelSchema } from './common.js';
import { ExecutionModeSchema } from './execution.js';
import { TaskKindSchema } from './task.js';

export const METRIC_IDS = [
  'lead_time',
  'cycle_time',
  'queue_time',
  'completion_rate',
  'first_pass_rate',
  'repair_cycles',
  'repair_success_rate',
  'provider_failure_rate',
  'findings_per_review',
  'refuted_rate',
  'human_intervention_rate',
  'merge_conflict_rate',
  'cost_per_merged_task',
  'tokens_per_merged_task',
] as const;
export const MetricIdSchema = z.enum(METRIC_IDS);
export type MetricId = z.infer<typeof MetricIdSchema>;

export const METRIC_DIMENSIONS = [
  'project',
  'provider',
  'mode',
  'role',
  'kind',
  'risk',
  'model',
  'effort',
  'prompt',
] as const;
export const MetricDimensionSchema = z.enum(METRIC_DIMENSIONS);
export type MetricDimension = z.infer<typeof MetricDimensionSchema>;

/** Which work is measured. How a filter on executions picks tasks is explained in docs/metrics.md. */
export const MetricFilterSchema = z.object({
  /** Project id. */
  project: z.string().max(128).optional(),
  provider: ProviderIdSchema.optional(),
  mode: ExecutionModeSchema.optional(),
  role: AgentRoleSchema.optional(),
  kind: TaskKindSchema.optional(),
  risk: RiskLevelSchema.optional(),
  model: z.string().max(200).optional(),
  effort: z.string().max(50).optional(),
  /** `mode.implement@3` */
  prompt: z.string().max(200).optional(),
  /** ISO time, inclusive. */
  from: z.iso.datetime({ offset: true }).optional(),
  /** ISO time, exclusive. */
  to: z.iso.datetime({ offset: true }).optional(),
});
export type MetricFilter = z.infer<typeof MetricFilterSchema>;

export const OutcomeQuerySchema = MetricFilterSchema.extend({
  bucket: z.enum(['day', 'week', 'month']).optional().describe('adds a trend to every metric'),
  by: MetricDimensionSchema.optional().describe('adds the same metrics for every value of a dimension'),
}).strict();
export type OutcomeQuery = z.infer<typeof OutcomeQuerySchema>;

export const MetricValueSchema = z.object({
  /** Null when there is nothing to measure: never 0 instead of "unknown". */
  value: z.number().nullable(),
  /** Number of samples behind the value. */
  n: z.number().int(),
  /** Number of different tasks behind the value. */
  tasks: z.number().int(),
});
export type MetricValue = z.infer<typeof MetricValueSchema>;

export const MetricResultSchema = MetricValueSchema.extend({
  id: MetricIdSchema,
  title: z.string(),
  unit: z.enum(['ms', 'ratio', 'count', 'usd', 'tokens']),
  aggregate: z.enum(['median', 'mean', 'rate']),
  better: z.enum(['higher', 'lower']),
  about: z.string(),
  /** For a metric with parts, e.g. findings by severity. */
  parts: z.record(z.string(), z.number()).optional(),
  /** For cost and tokens: how many of the executions reported them, and which providers did not. */
  coverage: z
    .object({
      known: z.number().int(),
      total: z.number().int(),
      missing: z.record(z.string(), z.number().int()),
    })
    .optional(),
  trend: z.array(MetricValueSchema.extend({ from: z.string() })).optional(),
});
export type MetricResult = z.infer<typeof MetricResultSchema>;

export const OutcomeReportSchema = z.object({
  filter: OutcomeQuerySchema,
  metrics: z.array(MetricResultSchema),
  /** What is left out of the metrics above, counted here instead. */
  separate: z.object({
    cancelledTasks: z.number().int(),
    openTasks: z.number().int(),
    generatedTasks: z.number().int(),
    mockTasks: z.number().int(),
    runningExecutions: z.number().int(),
    cancelledExecutions: z.number().int(),
    interruptedExecutions: z.number().int(),
    rateLimitedExecutions: z.number().int(),
  }),
  slices: z
    .array(z.object({ key: z.string(), label: z.string(), metrics: z.array(MetricResultSchema) }))
    .optional(),
});
export type OutcomeReport = z.infer<typeof OutcomeReportSchema>;

/** The tasks behind one value. */
export const MetricTasksSchema = MetricValueSchema.extend({
  id: MetricIdSchema,
  items: z.array(
    z.object({
      taskId: z.string(),
      projectId: z.string(),
      key: z.string(),
      title: z.string(),
      state: z.string(),
      value: z.number(),
      samples: z.number().int(),
    }),
  ),
});
export type MetricTasks = z.infer<typeof MetricTasksSchema>;
