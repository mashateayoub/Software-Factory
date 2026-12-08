import { scopeOverlaps } from '@factory/policy-engine';
import type { TaskState } from '@factory/contracts';
import { makeEvent, type EventBus } from './events.js';
import type { FactoryStore, JobRecord, TaskRecord } from './store.js';

/**
 * States in which a task owns its file scope: from assignment until its work is merged.
 * A task whose scope overlaps an owner's waits, so parallel work never collides at merge time.
 * BLOCKED / FAILED / MERGE_CONFLICT tasks need a human and do not hold ownership.
 */
export const OWNERSHIP_STATES: ReadonlySet<TaskState> = new Set([
  'ASSIGNED',
  'EXECUTING',
  'VALIDATING',
  'REVIEWING',
  'REWORK_REQUIRED',
  'APPROVAL_PENDING',
  'APPROVED',
  'MERGING',
]);

/** Other tasks of the project that currently own a file scope overlapping `task`'s. */
export async function scopeConflicts(
  store: FactoryStore,
  task: TaskRecord,
): Promise<Array<{ task: TaskRecord; overlaps: Array<[string, string]> }>> {
  const tasks = await store.listTasks({ projectId: task.projectId });
  return tasks
    .filter((t) => t.id !== task.id && OWNERSHIP_STATES.has(t.state))
    .map((t) => ({ task: t, overlaps: scopeOverlaps(task.allowedPaths, t.allowedPaths) }))
    .filter((c) => c.overlaps.length > 0);
}

/** Enqueue the current run of a READY task (idempotent per run) and audit it. */
export async function enqueueTaskRun(
  store: FactoryStore,
  bus: EventBus,
  task: TaskRecord,
  actor: string,
  reason: string,
): Promise<JobRecord> {
  const job = await store.enqueueJob({
    type: 'run_task',
    taskId: task.id,
    idempotencyKey: `${task.id}:run${task.runNumber}`,
  });
  const e = makeEvent(
    'job.enqueued',
    { projectId: task.projectId, taskId: task.id, correlationId: job.id },
    actor,
    {
      jobId: job.id,
      type: 'run_task',
      reason,
    },
  );
  await store.appendAudit(e);
  bus.publish(e);
  return job;
}
