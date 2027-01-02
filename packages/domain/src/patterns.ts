import type { CauseItem, Detector, Pattern, ProviderId } from '@factory/contracts';
import { wilson } from './evaluation-report.js';
import type { ExecutionFact, OutcomeFacts, TaskFact } from './metrics.js';

/** When something is worth reporting. One occurrence counts only if it cost this much by itself. */
export const PATTERN_THRESHOLDS = {
  minTasks: 2,
  singleTaskExecutions: 15,
  singleTaskUsd: 5,
  /** A task is in a repair loop from this many repairs, or this many executions. */
  loopRepairs: 3,
  loopExecutions: 10,
  /** A gate that passed this often and never failed. */
  silentGateRuns: 20,
  /** Tasks of one kind each provider must have done before they are compared. */
  providerTasks: 5,
} as const;

export interface GateFact {
  projectId: string;
  taskId: string;
  name: string;
  passed: boolean;
}

export interface PatternInput {
  facts: OutcomeFacts;
  /** Per task, as `classify` labels them. */
  causes: ReadonlyMap<string, readonly CauseItem[]>;
  gates: readonly GateFact[];
}

export type FoundPattern = Pick<
  Pattern,
  'projectId' | 'detector' | 'signature' | 'title' | 'summary' | 'taskIds' | 'size' | 'confidence'
>;

/** A repair is an implementation after a review or check sent the work back. */
const isRepair = (e: ExecutionFact) => e.mode === 'implement' && e.cycle > 0;

export function detectPatterns(input: PatternInput, t = PATTERN_THRESHOLDS): FoundPattern[] {
  // Mock executions are rehearsals; they are no evidence of anything, and neither is a task that had no other.
  const ran = new Set(input.facts.executions.map((e) => e.taskId));
  const ranForReal = new Set(
    input.facts.executions.filter((e) => e.provider !== 'mock').map((e) => e.taskId),
  );
  const tasks = input.facts.tasks.filter((x) => !x.generated && (!ran.has(x.id) || ranForReal.has(x.id)));
  const byId = new Map(tasks.map((x) => [x.id, x]));
  const runs = new Map<string, ExecutionFact[]>();
  for (const e of input.facts.executions)
    if (e.provider !== 'mock' && byId.has(e.taskId)) runs.set(e.taskId, [...(runs.get(e.taskId) ?? []), e]);
  const lastEvent = new Map<string, string>();
  for (const e of input.facts.events)
    if (!lastEvent.has(e.taskId) || e.at > lastEvent.get(e.taskId)!) lastEvent.set(e.taskId, e.at);

  const size = (ids: readonly string[]): Pattern['size'] => {
    const all = ids.flatMap((id) => runs.get(id) ?? []);
    const costs = all.flatMap((e) => (e.costUsd === null ? [] : [e.costUsd]));
    const elapsed = ids.map((id) => {
      const first = (runs.get(id) ?? []).map((e) => e.startedAt).sort()[0];
      const last = lastEvent.get(id);
      return first && last ? Math.max(0, Date.parse(last) - Date.parse(first)) : 0;
    });
    return {
      tasks: ids.length,
      executions: all.length,
      costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
      tokens: all.reduce((n, e) => n + (e.tokens ?? 0), 0),
      elapsedMs: elapsed.reduce((a, b) => a + b, 0),
    };
  };
  const expensive = (s: Pattern['size']) =>
    s.executions >= t.singleTaskExecutions || (s.costUsd ?? 0) >= t.singleTaskUsd;

  const found: FoundPattern[] = [];
  const add = (
    detector: Detector,
    projectId: string,
    key: string,
    ids: readonly string[],
    title: string,
    summary: string,
  ) => {
    const taskIds = [...new Set(ids)].sort();
    const s = size(taskIds);
    if (taskIds.length < t.minTasks && !expensive(s)) return;
    found.push({
      projectId,
      detector,
      signature: `${detector}:${key}`,
      title,
      summary,
      taskIds,
      size: s,
      confidence: taskIds.length >= 8 ? 'high' : taskIds.length >= 4 ? 'medium' : 'low',
    });
  };
  const keys = (ids: readonly string[]) =>
    ids
      .map((id) => byId.get(id)!.key)
      .sort()
      .join(', ');
  const group = <T>(items: readonly T[], key: (x: T) => string) => {
    const by = new Map<string, T[]>();
    for (const x of items) by.set(key(x), [...(by.get(key(x)) ?? []), x]);
    return [...by.entries()].sort(([a], [b]) => a.localeCompare(b));
  };

  // The same cause on tasks of the same kind.
  const labelled = tasks.flatMap((task) =>
    (input.causes.get(task.id) ?? [])
      .filter((i) => i.kind !== 'stop' && i.cause !== 'unclassified')
      .map((item) => ({ task, cause: item.cause })),
  );
  for (const [, xs] of group(labelled, (x) => `${x.task.projectId} ${x.cause} ${x.task.kind}`)) {
    const { task, cause } = xs[0]!;
    const ids = [...new Set(xs.map((x) => x.task.id))];
    const detector =
      cause === 'over-rated-finding'
        ? 'severity-drift'
        : cause === 'missing-context'
          ? 'missing-context'
          : 'recurring-cause';
    add(
      detector,
      task.projectId,
      `${cause}:${task.kind}`,
      ids,
      `${cause} keeps coming back on ${task.kind} tasks`,
      `${xs.length} failed checks or blocking findings with the cause ${cause}, on ${keys(ids)}.`,
    );
  }

  // Tasks that went round and round.
  const looping = tasks.filter((task) => {
    const es = runs.get(task.id) ?? [];
    return es.filter(isRepair).length >= t.loopRepairs || es.length >= t.loopExecutions;
  });
  for (const task of looping) {
    const es = runs.get(task.id)!;
    const repairs = es.filter(isRepair).length;
    if (expensive(size([task.id])))
      add(
        'repair-loop',
        task.projectId,
        `task:${task.id}`,
        [task.id],
        `${task.key} went through a long review loop`,
        `${es.length} executions, ${repairs} of them repairs, ${es.filter((e) => e.mode === 'review').length} reviews.`,
      );
  }
  for (const [, xs] of group(
    looping.filter((x) => !expensive(size([x.id]))),
    (x) => `${x.projectId} ${x.kind}`,
  ))
    add(
      'repair-loop',
      xs[0]!.projectId,
      `kind:${xs[0]!.kind}`,
      xs.map((x) => x.id),
      `${xs[0]!.kind} tasks repeatedly go into repair loops`,
      `Long repair loops on ${keys(xs.map((x) => x.id))}.`,
    );

  // Work that does not fit into one execution.
  const ranOut = tasks.filter((task) =>
    (runs.get(task.id) ?? []).some((e) => e.status === 'timed_out' || e.status === 'budget_exhausted'),
  );
  for (const [, xs] of group(ranOut, (x) => `${x.projectId} ${x.kind}`))
    add(
      'task-too-large',
      xs[0]!.projectId,
      `kind:${xs[0]!.kind}`,
      xs.map((x) => x.id),
      `${xs[0]!.kind} tasks run out of time or money`,
      `Executions timed out or reached their budget on ${keys(xs.map((x) => x.id))}. The tasks may be too large.`,
    );

  // A check that never says no may be checking nothing.
  for (const [, xs] of group(
    input.gates.filter((g) => byId.has(g.taskId)),
    (g) => `${g.projectId} ${g.name}`,
  )) {
    if (xs.length < t.silentGateRuns || xs.some((g) => !g.passed)) continue;
    const ids = [...new Set(xs.map((g) => g.taskId))];
    add(
      'silent-gate',
      xs[0]!.projectId,
      `gate:${xs[0]!.name}`,
      ids,
      `The check "${xs[0]!.name}" has never failed`,
      `${xs.length} results on ${ids.length} tasks, all passes. It may not check what it is meant to.`,
    );
  }

  // One provider needing repairs clearly more often than another, on the same kind of work.
  const first = (task: TaskFact) =>
    (runs.get(task.id) ?? [])
      .filter((e) => e.mode === 'implement')
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0]?.provider;
  const done = tasks.flatMap((task) => {
    const provider = task.state === 'COMPLETED' ? first(task) : undefined;
    const accepted = !(runs.get(task.id) ?? []).some((e) => isRepair(e) || e.runNumber > 1);
    return provider ? [{ task, provider, accepted }] : [];
  });
  for (const [, xs] of group(done, (x) => `${x.task.projectId} ${x.task.kind}`)) {
    const providers = group(xs, (x) => x.provider)
      .filter(([, mine]) => mine.length >= t.providerTasks)
      .map(([provider, mine]) => {
        const passed = mine.filter((x) => x.accepted).length;
        return { provider: provider as ProviderId, mine, passed, interval: wilson(passed, mine.length)! };
      });
    for (const p of providers) {
      // Only when even the best case of one is below the worst case of the other.
      const better = providers.find((q) => p.interval[1] < q.interval[0]);
      if (!better) continue;
      const { task } = p.mine[0]!;
      add(
        'weak-provider',
        task.projectId,
        `${p.provider}:${task.kind}`,
        p.mine.map((x) => x.task.id),
        `${p.provider} needs more repairs on ${task.kind} tasks`,
        `Accepted without repair: ${p.passed} of ${p.mine.length} with ${p.provider}, ${better.passed} of ${better.mine.length} with ${better.provider}.`,
      );
    }
  }
  return found.sort(
    (a, b) => a.projectId.localeCompare(b.projectId) || a.signature.localeCompare(b.signature),
  );
}
