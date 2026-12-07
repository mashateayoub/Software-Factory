import type { Task, TaskState } from './model';

/** Board columns: each groups adjacent task states; stopped work has its own column. */
export interface Station {
  id: string;
  name: string;
  hint: string;
  states: readonly TaskState[];
}

export const STATIONS: readonly Station[] = [
  {
    id: 'queue',
    name: 'Backlog',
    hint: 'Ready, waiting or blocked',
    states: ['DRAFT', 'SPECIFIED', 'PLANNED', 'READY', 'BLOCKED', 'PAUSED'],
  },
  { id: 'build', name: 'In progress', hint: 'Planning and implementing', states: ['ASSIGNED', 'EXECUTING'] },
  {
    id: 'verify',
    name: 'In review',
    hint: 'Quality gates and independent review',
    states: ['VALIDATING', 'REVIEWING', 'REWORK_REQUIRED'],
  },
  {
    id: 'gate',
    name: 'Approval',
    hint: 'Awaiting a human decision, then merging',
    states: ['APPROVAL_PENDING', 'APPROVED', 'MERGING', 'MERGED'],
  },
  { id: 'done', name: 'Done', hint: 'Merged and completed', states: ['COMPLETED'] },
];

export const SIDING: Station = {
  id: 'siding',
  name: 'Needs attention',
  hint: 'Failed, cancelled or conflicting',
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
/** Sentence case for labels: "Approval pending". */
export const stateLabel = (s: TaskState) => {
  const h = humanState(s);
  return h[0]!.toUpperCase() + h.slice(1);
};
