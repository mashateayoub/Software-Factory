import type { FactoryEvent, ProviderId, TaskState } from '@factory/contracts';
import { FactoryError } from '@factory/contracts';
import { ACTIVE_STATES } from '@factory/domain';
import { currentSpecification } from './specification-view.js';
import type { ExecutionRecord, FactoryStore } from './store.js';

/** What a person did, as the audit trail recorded it. */
export interface HumanDecision {
  at: string;
  actor: string;
  what: string;
  /** The task, specification, release or settings it was about. */
  subject: string | null;
  note: string | null;
}
export interface UsageLine {
  provider: ProviderId;
  mode: string;
  executions: number;
  failed: number;
  /** Null when the provider reports no cost (Codex reports tokens only). */
  costUsd: number | null;
  tokens: number;
  minutes: number;
}
export interface ReportTask {
  key: string;
  title: string;
  risk: string;
  state: TaskState;
  implementer: ProviderId | null;
  reviewer: ProviderId | null;
  runs: number;
  repairs: number;
  /** Findings of the independent reviews, by severity. */
  findings: Record<string, number>;
  gates: { passed: number; failed: number };
  pullRequest: string | null;
}
export interface ReportSpecification {
  key: string;
  title: string;
  state: string;
  runs: number;
  /** What the version in force holds: the person's edit, if there is one. */
  requirements: number;
  decisions: number;
  endpoints: number;
  tasks: number;
}
export interface ExecutionReport {
  project: { id: string; name: string };
  period: { from: string; to: string } | null;
  totals: {
    executions: number;
    failedExecutions: number;
    costUsd: number;
    tokens: number;
    /** Sum of execution times. Executions that ran side by side both count. */
    minutes: number;
    /** Executions without a usable time. They are not in `minutes`. */
    untimedExecutions: number;
    /** The most tasks that had an agent running at the same moment. */
    tasksAtOnce: number;
    tasks: number;
    completedTasks: number;
    repairs: number;
    decisions: number;
  };
  usage: UsageLine[];
  specifications: ReportSpecification[];
  tasks: ReportTask[];
  releases: Array<{ version: string; state: string; sha: string }>;
  deployments: Array<{ environment: string; version: string | null; state: string }>;
  decisions: HumanDecision[];
  /** True when the audit trail is longer than what was read: the oldest decisions are missing. */
  auditTruncated: boolean;
}

/** Actors of steps the factory takes by itself. */
const FACTORY_ACTORS: ReadonlySet<string> = new Set([
  'orchestrator',
  'factory',
  'job-worker',
  'scheduler',
  'pr-sync',
]);
const DECISIONS: Readonly<Record<string, string>> = {
  'approval.granted': 'approved a change',
  'approval.rejected': 'rejected a change',
  'specification.edited': 'edited a specification',
  'task.operational_plan.attached': 'wrote an operational plan',
  'task.operational_plan.approved': 'approved an operational plan',
  'task.tests.accepted': 'accepted removed or weakened tests',
  'finding.accepted': 'accepted a scanner finding',
  'finding.acceptance.withdrawn': 'withdrew the acceptance of a scanner finding',
  'task.planning.changed': 'changed how a task is planned',
  'knowledge.created': 'added project knowledge',
  'knowledge.updated': 'changed project knowledge',
  'knowledge.confirmed': 'confirmed project knowledge',
  'knowledge.deleted': 'deleted project knowledge',
  'project.updated': 'changed the project settings',
  'release.edited': 'edited a release',
  'release.approved': 'approved a release',
  'release.rejected': 'rejected a release',
  'deployment.approved': 'approved a deployment',
  'deployment.rejected': 'rejected a deployment',
};
const SPECIFICATION: Readonly<Record<string, string>> = {
  APPROVED: 'approved a specification',
  REJECTED: 'rejected a specification',
  DRAFTING: 'asked for a specification again',
  CANCELLED: 'cancelled a specification',
};

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);

function decision(e: FactoryEvent): string | null {
  if (FACTORY_ACTORS.has(e.actor)) return null;
  if (e.type === 'task.transitioned') {
    if (e.payload.to === 'CANCELLED') return 'cancelled a task';
    return e.payload.newRun === undefined ? null : 'retried a task';
  }
  if (e.type === 'specification.transitioned') return SPECIFICATION[String(e.payload.to)] ?? null;
  return DECISIONS[e.type] ?? null;
}

/** Null when the times cannot be used: still running, or the clock of the machine was set back meanwhile. */
function minutesOf(e: Pick<ExecutionRecord, 'startedAt' | 'finishedAt'>): number | null {
  if (!e.finishedAt) return null;
  const ms = Date.parse(e.finishedAt) - Date.parse(e.startedAt);
  return ms < 0 ? null : ms / 60_000;
}
/** Not simply the first and last event: the clock can be set back between two events. */
function period(audit: readonly FactoryEvent[]): ExecutionReport['period'] {
  const first = audit[0];
  if (!first) return null;
  let from = first.at;
  let to = first.at;
  for (const { at } of audit) {
    if (at < from) from = at;
    if (at > to) to = at;
  }
  return { from, to };
}
const round = (n: number, digits: number) => Number(n.toFixed(digits));

function usageLines(executions: readonly ExecutionRecord[]): UsageLine[] {
  const lines = new Map<string, UsageLine>();
  for (const e of executions) {
    const id = `${e.provider} ${e.mode}`;
    const line = lines.get(id) ?? {
      provider: e.provider,
      mode: e.mode,
      executions: 0,
      failed: 0,
      costUsd: null,
      tokens: 0,
      minutes: 0,
    };
    const usage = e.result?.usage;
    line.executions++;
    if (e.result && e.result.status !== 'succeeded') line.failed++;
    if (usage?.costUsd !== undefined) line.costUsd = (line.costUsd ?? 0) + usage.costUsd;
    line.tokens += (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
    line.minutes += minutesOf(e) ?? 0;
    lines.set(id, line);
  }
  return [...lines.values()]
    .map((l) => ({
      ...l,
      costUsd: l.costUsd === null ? null : round(l.costUsd, 4),
      minutes: round(l.minutes, 1),
    }))
    .sort((a, b) => `${a.provider} ${a.mode}`.localeCompare(`${b.provider} ${b.mode}`));
}

/** The most tasks with a running agent at one moment. Two agents of one task count once. */
export function tasksAtOnce(
  executions: ReadonlyArray<Pick<ExecutionRecord, 'taskId' | 'startedAt' | 'finishedAt'>>,
): number {
  const steps = executions
    .flatMap((e) => {
      // No time at all, or one that runs backwards, is never beside another.
      if (!e.taskId || (e.finishedAt && !minutesOf(e))) return [];
      const start = { at: Date.parse(e.startedAt), task: e.taskId, change: 1 };
      return e.finishedAt ? [start, { at: Date.parse(e.finishedAt), task: e.taskId, change: -1 }] : [start];
    })
    // One that ends when another starts is not running beside it.
    .sort((a, b) => a.at - b.at || a.change - b.change);
  const running = new Map<string, number>();
  let most = 0;
  for (const s of steps) {
    const n = (running.get(s.task) ?? 0) + s.change;
    if (n > 0) running.set(s.task, n);
    else running.delete(s.task);
    most = Math.max(most, running.size);
  }
  return most;
}

/**
 * What a project took to build: usage, repairs, findings and every decision of a person. Everything is read
 * from what the factory stored while it worked; nothing is estimated.
 */
export async function executionReport(
  store: FactoryStore,
  projectId: string,
  auditLimit = 100_000,
): Promise<ExecutionReport> {
  const project = await store.getProject(projectId);
  if (!project) throw new FactoryError('NOT_FOUND', `project ${projectId} not found`);
  const [tasks, specifications, releases, deployments, audit] = await Promise.all([
    store.listTasks({ projectId }),
    store.listSpecifications({ projectId }),
    store.listReleases(projectId),
    store.listDeployments(projectId),
    store.listAudit({ projectId, limit: auditLimit }),
  ]);
  const names = new Map(tasks.map((t) => [t.id, t.key]));
  const repairs = new Map<string, number>();
  for (const e of audit)
    if (e.type === 'task.rework.requested' && e.taskId)
      repairs.set(e.taskId, (repairs.get(e.taskId) ?? 0) + 1);

  const executions: ExecutionRecord[] = [];
  for (const s of specifications) executions.push(...(await store.listSpecificationExecutions(s.id)));
  const reported: ReportTask[] = [];
  for (const t of tasks) {
    const [own, reviews, gates] = await Promise.all([
      store.listExecutions(t.id),
      store.listReviews(t.id),
      store.listGateResults(t.id),
    ]);
    executions.push(...own);
    const findings: Record<string, number> = {};
    for (const f of reviews.flatMap((r) => r.review.findings))
      findings[f.severity] = (findings[f.severity] ?? 0) + 1;
    reported.push({
      key: t.key,
      title: t.title,
      risk: t.risk,
      state: t.state,
      implementer: t.implementerProvider,
      reviewer: t.reviewerProvider,
      runs: t.runNumber,
      repairs: repairs.get(t.id) ?? 0,
      findings,
      gates: {
        passed: gates.filter((g) => g.result.status === 'PASSED').length,
        failed: gates.filter((g) => g.result.status === 'FAILED').length,
      },
      pullRequest: t.pullRequestUrl,
    });
  }
  const decisions = audit.flatMap((e): HumanDecision[] => {
    const what = decision(e);
    if (!what) return [];
    const subject =
      names.get(e.taskId ?? '') ??
      text(e.payload.specification) ??
      // Which settings; their values can be private paths.
      (e.type === 'project.updated' ? Object.keys(e.payload).join(', ') : null) ??
      text(e.payload.version) ??
      text(e.payload.title);
    return [
      { at: e.at, actor: e.actor, what, subject, note: text(e.payload.note) ?? text(e.payload.reason) },
    ];
  });
  // A worker that died leaves an execution without an end; only that of a task still at work is running.
  const active = new Set(tasks.filter((t) => ACTIVE_STATES.has(t.state)).map((t) => t.id));
  const timed = executions.filter((e) => e.finishedAt || active.has(e.taskId ?? ''));
  const usage = usageLines(executions);
  const sum = (of: (l: UsageLine) => number) => usage.reduce((n, l) => n + of(l), 0);
  return {
    project: { id: project.id, name: project.name },
    period: period(audit),
    totals: {
      executions: executions.length,
      failedExecutions: sum((l) => l.failed),
      costUsd: round(
        sum((l) => l.costUsd ?? 0),
        4,
      ),
      tokens: sum((l) => l.tokens),
      minutes: round(
        sum((l) => l.minutes),
        1,
      ),
      untimedExecutions: executions.filter((e) => minutesOf(e) === null).length,
      tasksAtOnce: tasksAtOnce(timed),
      tasks: tasks.length,
      completedTasks: tasks.filter((t) => t.state === 'COMPLETED').length,
      repairs: reported.reduce((n, t) => n + t.repairs, 0),
      decisions: decisions.length,
    },
    usage,
    specifications: specifications.map((s) => {
      const { product, design } = currentSpecification(s);
      return {
        key: s.key,
        title: s.title,
        state: s.state,
        runs: s.runNumber,
        requirements: product?.requirements.length ?? 0,
        decisions: design?.decisions.length ?? 0,
        endpoints: design?.api.length ?? 0,
        tasks: s.createdTaskIds.length,
      };
    }),
    tasks: reported,
    releases: releases.map((r) => ({ version: r.version, state: r.state, sha: r.sha })),
    deployments: deployments.map((d) => ({
      environment: d.environment,
      version: releases.find((r) => r.id === d.releaseId)?.version ?? null,
      state: d.state,
    })),
    decisions,
    auditTruncated: audit.length >= auditLimit,
  };
}
