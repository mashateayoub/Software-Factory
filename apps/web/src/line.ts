import type { Task, TaskState } from './model';

/**
 * The workflow drawn as a railway line: each station groups adjacent task states.
 * States that stop the line (failures, conflicts, cancellations) sit on a siding.
 */
export interface Station {
  id: string;
  name: string;
  hint: string;
  states: readonly TaskState[];
}

export const STATIONS: readonly Station[] = [
  {
    id: 'queue',
    name: 'Queue',
    hint: 'specified, waiting or blocked',
    states: ['DRAFT', 'SPECIFIED', 'PLANNED', 'READY', 'BLOCKED', 'PAUSED'],
  },
  { id: 'build', name: 'Build', hint: 'assigned and implementing', states: ['ASSIGNED', 'EXECUTING'] },
  {
    id: 'verify',
    name: 'Verify',
    hint: 'gates, review, rework',
    states: ['VALIDATING', 'REVIEWING', 'REWORK_REQUIRED'],
  },
  { id: 'gate', name: 'Gate', hint: 'human approval', states: ['APPROVAL_PENDING', 'APPROVED'] },
  { id: 'merge', name: 'Merge', hint: 'integrating', states: ['MERGING', 'MERGED'] },
  { id: 'done', name: 'Done', hint: 'completed', states: ['COMPLETED'] },
];

export const SIDING: Station = {
  id: 'siding',
  name: 'Siding',
  hint: 'stopped: needs a decision',
  states: ['FAILED', 'TIMED_OUT', 'BUDGET_EXHAUSTED', 'POLICY_VIOLATION', 'MERGE_CONFLICT', 'CANCELLED'],
};

/** States in which an agent or the factory is actively working on the task. */
export const LIVE_STATES: ReadonlySet<TaskState> = new Set([
  'ASSIGNED',
  'EXECUTING',
  'VALIDATING',
  'REVIEWING',
  'REWORK_REQUIRED',
  'MERGING',
]);

export type Tone = 'live' | 'attention' | 'clear' | 'stopped' | 'idle';

/** One of five lamp colours per state: the whole palette of meaning on the board. */
export function toneOf(state: TaskState): Tone {
  if (LIVE_STATES.has(state)) return 'live';
  if (state === 'APPROVAL_PENDING' || state === 'BLOCKED' || state === 'MERGE_CONFLICT') return 'attention';
  if (state === 'COMPLETED' || state === 'MERGED' || state === 'APPROVED') return 'clear';
  if (SIDING.states.includes(state)) return 'stopped';
  return 'idle';
}

export function stationOf(state: TaskState): Station {
  return STATIONS.find((s) => s.states.includes(state)) ?? SIDING;
}

/** Tasks grouped by station (every station present, siding last), most recently updated first. */
export function groupByStation(tasks: readonly Task[]): Array<{ station: Station; tasks: Task[] }> {
  return [...STATIONS, SIDING].map((station) => ({
    station,
    tasks: tasks
      .filter((t) => station.states.includes(t.state))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  }));
}

export const humanState = (s: TaskState) => s.toLowerCase().replace(/_/g, ' ');
