import { z } from 'zod';

export const FACTORY_EVENT_TYPES = [
  'project.created',
  'task.created',
  'task.transitioned',
  'task.assigned',
  'routing.decided',
  'plan.completed',
  'workspace.created',
  'workspace.cleaned',
  'agent.execution.started',
  'agent.event',
  'agent.execution.completed',
  'agent.execution.failed',
  'quality_gate.passed',
  'quality_gate.failed',
  'review.completed',
  'task.rework.requested',
  'task.escalated',
  'policy.violation',
  'approval.requested',
  'approval.granted',
  'approval.rejected',
  'merge.started',
  'merge.revalidated',
  'merge.completed',
  'merge.conflict',
  'pull_request.opened',
  'pull_request.closed',
  'task.unblocked',
  'job.enqueued',
  'job.failed',
  'workflow.completed',
] as const;
export const FactoryEventTypeSchema = z.enum(FACTORY_EVENT_TYPES);
export type FactoryEventType = z.infer<typeof FactoryEventTypeSchema>;

export const FactoryEventSchema = z.object({
  id: z.string(),
  type: FactoryEventTypeSchema,
  at: z.string(),
  projectId: z.string(),
  workflowId: z.string().nullable(),
  taskId: z.string().nullable(),
  executionId: z.string().nullable(),
  correlationId: z.string(),
  actor: z.string(),
  payloadVersion: z.literal(1),
  payload: z.record(z.string(), z.unknown()),
});
export type FactoryEvent = z.infer<typeof FactoryEventSchema>;
