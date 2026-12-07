import { FactoryError, type TaskState } from '@factory/contracts';

/**
 * The only legal task transitions. Agents never call this; the orchestrator does,
 * after verifying evidence for the move.
 */
export const TASK_TRANSITIONS: Readonly<Record<TaskState, readonly TaskState[]>> = {
  DRAFT: ['SPECIFIED', 'CANCELLED'],
  SPECIFIED: ['PLANNED', 'DRAFT', 'CANCELLED'],
  PLANNED: ['READY', 'BLOCKED', 'CANCELLED'],
  READY: ['ASSIGNED', 'BLOCKED', 'PAUSED', 'CANCELLED'],
  ASSIGNED: ['EXECUTING', 'READY', 'PAUSED', 'CANCELLED'],
  EXECUTING: [
    'VALIDATING',
    'FAILED',
    'TIMED_OUT',
    'BUDGET_EXHAUSTED',
    'POLICY_VIOLATION',
    'PAUSED',
    'CANCELLED',
  ],
  VALIDATING: ['REVIEWING', 'REWORK_REQUIRED', 'FAILED', 'POLICY_VIOLATION', 'CANCELLED'],
  REVIEWING: [
    'APPROVAL_PENDING',
    'REWORK_REQUIRED',
    'BLOCKED',
    'FAILED',
    'TIMED_OUT',
    'BUDGET_EXHAUSTED',
    'CANCELLED',
  ],
  REWORK_REQUIRED: ['EXECUTING', 'BLOCKED', 'FAILED', 'CANCELLED'],
  APPROVAL_PENDING: ['APPROVED', 'REWORK_REQUIRED', 'CANCELLED'],
  APPROVED: ['MERGING', 'CANCELLED'],
  MERGING: ['MERGED', 'MERGE_CONFLICT', 'FAILED'],
  MERGED: ['COMPLETED'],
  COMPLETED: [],
  BLOCKED: ['READY', 'CANCELLED'],
  FAILED: ['READY', 'CANCELLED'],
  CANCELLED: [],
  PAUSED: ['READY', 'CANCELLED'],
  TIMED_OUT: ['READY', 'CANCELLED'],
  BUDGET_EXHAUSTED: ['READY', 'CANCELLED'],
  POLICY_VIOLATION: ['READY', 'CANCELLED'],
  // READY: retry from the current target on a fresh branch (the conflicting branch is archived).
  MERGE_CONFLICT: ['READY', 'REWORK_REQUIRED', 'CANCELLED'],
};

export const TERMINAL_STATES: ReadonlySet<TaskState> = new Set(['COMPLETED', 'CANCELLED']);

/** States in which an orchestrator run is actively in progress (may be resumed after a crash). */
export const ACTIVE_STATES: ReadonlySet<TaskState> = new Set([
  'ASSIGNED',
  'EXECUTING',
  'VALIDATING',
  'REVIEWING',
  'REWORK_REQUIRED',
]);

export function canTransition(from: TaskState, to: TaskState): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

export interface TransitionRecord {
  from: TaskState;
  to: TaskState;
  reason: string;
  evidence?: Record<string, unknown>;
}

export function transition(
  from: TaskState,
  to: TaskState,
  reason: string,
  evidence?: Record<string, unknown>,
): TransitionRecord {
  if (!canTransition(from, to)) {
    throw new FactoryError('INVALID_TRANSITION', `Illegal task transition ${from} -> ${to}`, {
      from,
      to,
      reason,
    });
  }
  if (!reason.trim()) {
    throw new FactoryError('VALIDATION_FAILED', 'A transition requires a reason');
  }
  return { from, to, reason, ...(evidence ? { evidence } : {}) };
}
