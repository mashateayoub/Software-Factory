import {
  SeveritySchema,
  blockingFindings,
  actionableFindings,
  type AgentRole,
  type ExecutionMode,
  type FindingVerification,
  type MetricDimension,
  type MetricFilter,
  type MetricId,
  type MetricResult,
  type MetricTasks,
  type MetricValue,
  type OutcomeQuery,
  type OutcomeReport,
  type ProviderId,
  type ReviewResult,
  type RiskLevel,
  type TaskKind,
  type TaskState,
} from '@factory/contracts';

/*
 * Outcome metrics (docs/metrics.md). One definition of each number, computed from facts that both stores
 * return in the same shape. The samples behind a value are also what a drill-down shows, so a number and
 * the list of its tasks cannot disagree.
 */

/** Actors of steps the factory takes by itself. */
export const FACTORY_ACTORS: ReadonlySet<string> = new Set([
  'orchestrator',
  'factory',
  'job-worker',
  'scheduler',
  'pr-sync',
  'system',
]);

export interface TaskFact {
  id: string;
  projectId: string;
  key: string;
  title: string;
  kind: TaskKind;
  risk: RiskLevel;
  role: AgentRole;
  state: TaskState;
  createdAt: string;
  /** The factory wrote the change itself: no agent to judge. */
  generated: boolean;
}
export interface ExecutionFact {
  id: string;
  taskId: string;
  provider: ProviderId;
  version: string | null;
  mode: ExecutionMode;
  runNumber: number;
  cycle: number;
  status: 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out' | 'budget_exhausted';
  errorCode: string | null;
  startedAt: string;
  /** Null when the provider did not report it. */
  costUsd: number | null;
  tokens: number | null;
  model: string | null;
  effort: string | null;
  /** `template@version` */
  prompts: string[];
}
export interface ReviewFact {
  taskId: string;
  executionId: string;
  runNumber: number;
  cycle: number;
  at: string;
  bySeverity: Record<string, number>;
  /** Blocking findings after verification: 0 means the change could pass. */
  open: number;
  confirmed: number;
  refuted: number;
}
export interface EventFact {
  taskId: string;
  type: string;
  at: string;
  actor: string;
  to: string | null;
  newRun: number | null;
  /** The type of the job a `job.enqueued` event asked for. */
  job: string | null;
}
export interface OutcomeFacts {
  tasks: TaskFact[];
  executions: ExecutionFact[];
  reviews: ReviewFact[];
  /** In the order in which they were recorded. */
  events: EventFact[];
}
/** The audit events metrics need; a store reads nothing else from the trail. */
export const OUTCOME_EVENTS = [
  'task.transitioned',
  'job.enqueued',
  'task.escalated',
  'approval.rejected',
  'task.tests.accepted',
  'task.criterion.changed',
  'merge.started',
  'merge.conflict',
] as const;

/** Both stores make review facts with this, from the findings and verdicts only. */
export function reviewFact(
  r: Pick<ReviewFact, 'taskId' | 'executionId' | 'runNumber' | 'cycle' | 'at'>,
  findings: ReadonlyArray<Pick<ReviewResult['findings'][number], 'id' | 'severity' | 'late'>>,
  verification: ReadonlyArray<Pick<FindingVerification, 'findingId' | 'verdict'>> | null,
): ReviewFact {
  const review = { findings } as unknown as ReviewResult;
  const bySeverity: Record<string, number> = {};
  for (const f of findings) bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
  const blocking = new Set(blockingFindings(review).map((f) => f.id));
  const verdicts = (verification ?? []).filter((v) => blocking.has(v.findingId)).map((v) => v.verdict);
  return {
    ...r,
    bySeverity,
    open: actionableFindings(review, verification).length,
    confirmed: verdicts.filter((v) => v === 'confirmed').length,
    refuted: verdicts.filter((v) => v === 'refuted').length,
  };
}

export const roleForMode = (mode: ExecutionMode, taskRole: AgentRole): AgentRole =>
  mode === 'review'
    ? 'independent-reviewer'
    : mode === 'plan' || mode === 'analyze'
      ? 'technical-lead'
      : mode === 'verify'
        ? 'qa-engineer'
        : taskRole;

interface Sample {
  taskId: string;
  at: string;
  value: number;
  parts?: Record<string, number>;
}
interface Work {
  task: TaskFact;
  executions: ExecutionFact[];
  reviews: ReviewFact[];
  events: EventFact[];
  /** When it reached COMPLETED or a state in which it stopped; null while it is still open. */
  ended: string | null;
}
interface Selected {
  /** Tasks the filter picks. */
  work: Work[];
  filter: MetricFilter;
}

const STOPPED: ReadonlySet<string> = new Set([
  'FAILED',
  'TIMED_OUT',
  'BUDGET_EXHAUSTED',
  'POLICY_VIOLATION',
  'MERGE_CONFLICT',
  'BLOCKED',
]);
const SEPARATE_ERRORS: ReadonlySet<string> = new Set(['EXECUTION_INTERRUPTED', 'PROVIDER_RATE_LIMITED']);

const matches = (e: ExecutionFact, role: AgentRole, f: MetricFilter) =>
  (!f.provider || e.provider === f.provider) &&
  (!f.mode || e.mode === f.mode) &&
  (!f.role || roleForMode(e.mode, role) === f.role) &&
  (!f.model || (e.model ?? 'default') === f.model) &&
  (!f.effort || (e.effort ?? 'default') === f.effort) &&
  (!f.prompt || e.prompts.includes(f.prompt));
const filtersExecutions = (f: MetricFilter) =>
  !!(f.provider || f.mode || f.role || f.model || f.effort || f.prompt);
/** A task belongs to who implemented it, unless the filter says which executions it means. */
const forTasks = (f: MetricFilter): MetricFilter =>
  f.mode || f.role || f.prompt ? f : { ...f, mode: 'implement' };
/** A review belongs to who reviewed it. */
const forReviews = (f: MetricFilter): MetricFilter =>
  f.mode || f.role || f.prompt ? f : { ...f, mode: 'review' };

const done = (w: Work) => w.task.state === 'COMPLETED' && w.ended !== null;
/** An agent worked on it and it came to an end, good or bad. A cancelled task says nothing about quality. */
const judged = (w: Work) => w.ended !== null && w.executions.some((e) => e.mode === 'implement');
const first = (w: Work, test: (e: EventFact) => boolean) => w.events.find(test)?.at ?? null;
/** Null when the clock was set back in between. */
const span = (from: string | null, to: string | null) => {
  if (!from || !to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return ms >= 0 ? ms : null;
};
const perTask = (value: (w: Work) => number | null) => (s: Selected) =>
  s.work.flatMap((w): Sample[] => {
    const v = w.ended ? value(w) : null;
    return v === null ? [] : [{ taskId: w.task.id, at: w.ended!, value: v }];
  });
const usage = (pick: (e: ExecutionFact) => number | null) => (s: Selected) =>
  s.work.flatMap((w): Sample[] => {
    if (!done(w)) return [];
    const known = counted(w, s.filter).flatMap((e) => pick(e) ?? []);
    return known.length ? [{ taskId: w.task.id, at: w.ended!, value: known.reduce((a, b) => a + b, 0) }] : [];
  });
/** Everything a task used, or what one mode of it used. */
const counted = (w: Work, f: MetricFilter) =>
  w.executions.filter((e) => e.status !== 'running' && (!f.mode || e.mode === f.mode));

const needsPerson = (e: EventFact) =>
  e.type === 'task.escalated' ||
  (!FACTORY_ACTORS.has(e.actor) &&
    (e.type === 'approval.rejected' ||
      e.type === 'task.tests.accepted' ||
      e.type === 'task.criterion.changed' ||
      e.newRun !== null));
const repairs = (w: Work) => {
  const seen = new Map<string, { runNumber: number; cycle: number; at: string }>();
  for (const e of w.executions)
    if (e.mode === 'implement' && e.cycle > 0 && e.status === 'succeeded')
      seen.set(`${e.runNumber}/${e.cycle}`, { runNumber: e.runNumber, cycle: e.cycle, at: e.startedAt });
  return [...seen.values()];
};

interface Definition extends Pick<MetricResult, 'title' | 'unit' | 'aggregate' | 'better' | 'about'> {
  samples(s: Selected): Sample[];
  usage?: (e: ExecutionFact) => number | null;
}
export const METRICS: Readonly<Record<MetricId, Definition>> = {
  lead_time: {
    title: 'Lead time',
    unit: 'ms',
    aggregate: 'median',
    better: 'lower',
    about: 'From the creation of a task to its completion, waiting for people included.',
    samples: perTask((w) => (done(w) ? span(w.task.createdAt, w.ended) : null)),
  },
  cycle_time: {
    title: 'Cycle time',
    unit: 'ms',
    aggregate: 'median',
    better: 'lower',
    about: 'From the first start of work on a task to its completion.',
    samples: perTask((w) =>
      done(w)
        ? span(
            first(w, (e) => e.type === 'task.transitioned' && e.to === 'ASSIGNED'),
            w.ended,
          )
        : null,
    ),
  },
  queue_time: {
    title: 'Time in the queue',
    unit: 'ms',
    aggregate: 'median',
    better: 'lower',
    about: 'From asking for a run to its start, for each run that started.',
    samples: (s) =>
      s.work.flatMap((w) => {
        const out: Sample[] = [];
        let asked: string | null = null;
        for (const e of w.events) {
          // Merging is queued too; only a request for a run starts the wait for one.
          if (e.type === 'job.enqueued' && e.job !== 'merge_task') asked ??= e.at;
          else if (e.type === 'task.transitioned' && e.to === 'ASSIGNED') {
            const ms = span(asked, e.at);
            if (ms !== null) out.push({ taskId: w.task.id, at: e.at, value: ms });
            asked = null;
          }
        }
        return out;
      }),
  },
  completion_rate: {
    title: 'Tasks completed',
    unit: 'ratio',
    aggregate: 'rate',
    better: 'higher',
    about: 'Of the tasks an agent worked on that came to an end: how many were completed.',
    samples: perTask((w) => (judged(w) ? Number(done(w)) : null)),
  },
  first_pass_rate: {
    title: 'Accepted at first pass',
    unit: 'ratio',
    aggregate: 'rate',
    better: 'higher',
    about: 'Of the same tasks: how many were completed without any repair, retry or rejection.',
    samples: perTask((w) =>
      judged(w)
        ? Number(
            done(w) &&
              !w.events.some(
                (e) =>
                  e.newRun !== null ||
                  e.type === 'approval.rejected' ||
                  (e.type === 'task.transitioned' && e.to === 'REWORK_REQUIRED'),
              ),
          )
        : null,
    ),
  },
  repair_cycles: {
    title: 'Repairs per task',
    unit: 'count',
    aggregate: 'mean',
    better: 'lower',
    about: 'How often the implementer was sent back by a check or a review, over all runs of a task.',
    samples: perTask((w) => (judged(w) ? repairs(w).length : null)),
  },
  repair_success_rate: {
    title: 'Repairs that worked',
    unit: 'ratio',
    aggregate: 'rate',
    better: 'higher',
    about: 'Of all finished repairs: after how many the checks passed and the review left nothing blocking.',
    samples: (s) =>
      s.work.flatMap((w) =>
        repairs(w).map((r) => ({
          taskId: w.task.id,
          at: r.at,
          // A review only starts when the checks have passed.
          value: Number(
            w.reviews.some((x) => x.runNumber === r.runNumber && x.cycle === r.cycle && x.open === 0),
          ),
        })),
      ),
  },
  provider_failure_rate: {
    title: 'Provider failures',
    unit: 'ratio',
    aggregate: 'rate',
    better: 'lower',
    about:
      'Of the executions that ended by themselves: how many failed or timed out. Interruptions, cancellations, usage limits and budget stops are left out.',
    samples: (s) =>
      s.work.flatMap((w) =>
        w.executions
          .filter(
            (e) =>
              e.status !== 'running' &&
              e.status !== 'cancelled' &&
              // Stopped by the factory's own limit, so it says nothing about the provider.
              e.status !== 'budget_exhausted' &&
              !SEPARATE_ERRORS.has(e.errorCode ?? '') &&
              matches(e, w.task.role, s.filter),
          )
          .map((e) => ({
            taskId: w.task.id,
            at: e.startedAt,
            value: Number(e.status === 'failed' || e.status === 'timed_out'),
          })),
      ),
  },
  findings_per_review: {
    title: 'Findings per review',
    unit: 'count',
    aggregate: 'mean',
    better: 'lower',
    about: 'What an independent review reports, by severity, before verification.',
    samples: (s) =>
      reviews(s).map(({ w, r }) => ({
        taskId: w.task.id,
        at: r.at,
        value: Object.values(r.bySeverity).reduce((a, b) => a + b, 0),
        parts: Object.fromEntries(SeveritySchema.options.map((x) => [x, r.bySeverity[x] ?? 0])),
      })),
  },
  refuted_rate: {
    title: 'Findings refuted',
    unit: 'ratio',
    aggregate: 'rate',
    better: 'lower',
    about: 'Of the blocking findings a verifier confirmed or refuted: how many it refuted.',
    samples: (s) =>
      reviews(s).flatMap(({ w, r }) =>
        [...Array<number>(r.confirmed).fill(0), ...Array<number>(r.refuted).fill(1)].map((value) => ({
          taskId: w.task.id,
          at: r.at,
          value,
        })),
      ),
  },
  human_intervention_rate: {
    title: 'Tasks that needed a person',
    unit: 'ratio',
    aggregate: 'rate',
    better: 'lower',
    about:
      'Of the tasks that came to an end: how many were escalated, rejected or retried by a person, or needed one to change a criterion or accept weakened tests. The normal approval is not counted.',
    samples: perTask((w) => (judged(w) ? Number(w.events.some(needsPerson)) : null)),
  },
  merge_conflict_rate: {
    title: 'Merge conflicts',
    unit: 'ratio',
    aggregate: 'rate',
    better: 'lower',
    about: 'Of the tasks whose merge was started: how many ran into a conflict.',
    samples: (s) =>
      s.work.flatMap((w) => {
        const at = first(w, (e) => e.type === 'merge.started');
        return at
          ? [{ taskId: w.task.id, at, value: Number(w.events.some((e) => e.type === 'merge.conflict')) }]
          : [];
      }),
  },
  cost_per_merged_task: {
    title: 'Cost per completed task',
    unit: 'usd',
    aggregate: 'median',
    better: 'lower',
    about:
      'What providers reported for all executions of a completed task. Codex reports no price, so its part is missing: see the coverage.',
    samples: usage((e) => e.costUsd),
    usage: (e) => e.costUsd,
  },
  tokens_per_merged_task: {
    title: 'Tokens per completed task',
    unit: 'tokens',
    aggregate: 'median',
    better: 'lower',
    about: 'Input and output tokens of all executions of a completed task, cached input included.',
    samples: usage((e) => e.tokens),
    usage: (e) => e.tokens,
  },
};

function reviews(s: Selected) {
  const f = forReviews(s.filter);
  return s.work.flatMap((w) => {
    const by = new Map(w.executions.map((e) => [e.id, e]));
    return w.reviews
      .filter((r) => {
        const e = by.get(r.executionId);
        return !filtersExecutions(s.filter) || (!!e && matches(e, w.task.role, f));
      })
      .map((r) => ({ w, r }));
  });
}

const MEASURES_EXECUTIONS: ReadonlySet<MetricId> = new Set([
  'provider_failure_rate',
  'findings_per_review',
  'refuted_rate',
]);
const inRange = (at: string, f: MetricFilter) => {
  const t = Date.parse(at);
  return (!f.from || t >= Date.parse(f.from)) && (!f.to || t < Date.parse(f.to));
};

function index(facts: OutcomeFacts): Work[] {
  const by = new Map<string, Work>(
    facts.tasks.map((task) => [task.id, { task, executions: [], reviews: [], events: [], ended: null }]),
  );
  for (const e of facts.executions) by.get(e.taskId)?.executions.push(e);
  for (const r of facts.reviews) by.get(r.taskId)?.reviews.push(r);
  for (const e of facts.events) by.get(e.taskId)?.events.push(e);
  for (const w of by.values())
    if (w.task.state === 'COMPLETED' || STOPPED.has(w.task.state))
      w.ended = w.events.findLast((e) => e.type === 'task.transitioned' && e.to === w.task.state)?.at ?? null;
  return [...by.values()];
}
const isMock = (w: Work) => w.executions.some((e) => e.provider === 'mock');
const about = (w: Work, f: MetricFilter) =>
  (!f.project || w.task.projectId === f.project) &&
  (!f.kind || w.task.kind === f.kind) &&
  (!f.risk || w.task.risk === f.risk);

/** Work that metrics may count: real, by agents. The mock provider only when it is asked for by name. */
const countable = (all: readonly Work[], f: MetricFilter) =>
  all.filter((w) => about(w, f) && !w.task.generated && isMock(w) === (f.provider === 'mock'));

function samplesOf(id: MetricId, all: readonly Work[], f: MetricFilter): Sample[] {
  const work = countable(all, f).filter(
    (w) =>
      MEASURES_EXECUTIONS.has(id) ||
      !filtersExecutions(f) ||
      w.executions.some((e) => matches(e, w.task.role, forTasks(f))),
  );
  return METRICS[id].samples({ work, filter: f }).filter((s) => inRange(s.at, f));
}

const push = <V>(m: Map<string, V[]>, key: string, value: V) => {
  const list = m.get(key);
  if (list) list.push(value);
  else m.set(key, [value]);
};
const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
function valueOf(id: MetricId, samples: readonly Sample[]): MetricValue {
  const xs = samples.map((s) => s.value);
  return {
    value: !xs.length ? null : METRICS[id].aggregate === 'median' ? median(xs) : mean(xs),
    n: xs.length,
    tasks: new Set(samples.map((s) => s.taskId)).size,
  };
}

/** Start of the day, week (Monday) or month a time is in, in UTC. */
export function bucketOf(at: string, bucket: NonNullable<OutcomeQuery['bucket']>): string {
  const d = new Date(at);
  const day = bucket === 'month' ? 1 : d.getUTCDate() - (bucket === 'week' ? (d.getUTCDay() + 6) % 7 : 0);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day)).toISOString();
}

function resultOf(
  id: MetricId,
  all: readonly Work[],
  f: MetricFilter,
  bucket: OutcomeQuery['bucket'],
): MetricResult {
  const { samples: _, usage: pick, ...about } = METRICS[id];
  const samples = samplesOf(id, all, f);
  const parts = samples[0]?.parts;
  const result: MetricResult = {
    id,
    ...about,
    ...valueOf(id, samples),
    ...(parts
      ? {
          parts: Object.fromEntries(
            Object.keys(parts).map((k) => [k, mean(samples.map((s) => s.parts?.[k] ?? 0))]),
          ),
        }
      : {}),
  };
  if (pick) {
    const executions = countable(all, f)
      .filter(
        (w) =>
          done(w) &&
          inRange(w.ended!, f) &&
          (!filtersExecutions(f) || w.executions.some((e) => matches(e, w.task.role, forTasks(f)))),
      )
      .flatMap((w) => counted(w, f));
    const missing: Record<string, number> = {};
    for (const e of executions) if (pick(e) === null) missing[e.provider] = (missing[e.provider] ?? 0) + 1;
    result.coverage = {
      known: executions.filter((e) => pick(e) !== null).length,
      total: executions.length,
      missing,
    };
  }
  if (bucket) {
    const buckets = new Map<string, Sample[]>();
    for (const s of samples) push(buckets, bucketOf(s.at, bucket), s);
    result.trend = [...buckets]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([from, xs]) => ({ from, ...valueOf(id, xs) }));
  }
  return result;
}

function valuesOf(by: MetricDimension, all: readonly Work[], f: MetricFilter): string[] {
  const work = countable(all, f);
  const executions = work.flatMap((w) =>
    w.executions.filter((e) => matches(e, w.task.role, f)).map((e) => ({ w, e })),
  );
  const values: string[] = {
    project: () => work.map((w) => w.task.projectId),
    kind: () => work.map((w) => w.task.kind as string),
    risk: () => work.map((w) => w.task.risk as string),
    provider: () => executions.map(({ e }) => e.provider as string),
    mode: () => executions.map(({ e }) => e.mode as string),
    role: () => executions.map(({ w, e }) => roleForMode(e.mode, w.task.role) as string),
    model: () => executions.map(({ e }) => e.model ?? 'default'),
    effort: () => executions.map(({ e }) => e.effort ?? 'default'),
    prompt: () => executions.flatMap(({ e }) => e.prompts),
  }[by]();
  return [...new Set(values)].sort();
}

const IDS = Object.keys(METRICS) as MetricId[];
export function outcomeReport(facts: OutcomeFacts, query: OutcomeQuery): OutcomeReport {
  const { bucket, by, ...f } = query;
  const all = index(facts);
  const mine = all.filter((w) => about(w, f));
  const real = countable(all, f);
  const executions = real
    .flatMap((w) => w.executions.filter((e) => matches(e, w.task.role, f)))
    .filter((e) => inRange(e.startedAt, f));
  const byCreation = (ws: Work[]) => ws.filter((w) => inRange(w.ended ?? w.task.createdAt, f)).length;
  return {
    filter: query,
    metrics: IDS.map((id) => resultOf(id, all, f, bucket)),
    separate: {
      cancelledTasks: byCreation(real.filter((w) => w.task.state === 'CANCELLED')),
      openTasks: byCreation(real.filter((w) => !w.ended && w.task.state !== 'CANCELLED')),
      generatedTasks: byCreation(mine.filter((w) => w.task.generated)),
      mockTasks: f.provider === 'mock' ? 0 : byCreation(mine.filter((w) => !w.task.generated && isMock(w))),
      runningExecutions: executions.filter((e) => e.status === 'running').length,
      cancelledExecutions: executions.filter((e) => e.status === 'cancelled').length,
      interruptedExecutions: executions.filter((e) => e.errorCode === 'EXECUTION_INTERRUPTED').length,
      rateLimitedExecutions: executions.filter((e) => e.errorCode === 'PROVIDER_RATE_LIMITED').length,
    },
    ...(by
      ? {
          slices: valuesOf(by, all, f).map((key) => ({
            key,
            label: key,
            metrics: IDS.map((id) => resultOf(id, all, { ...f, [by]: key }, bucket)),
          })),
        }
      : {}),
  };
}

/** The tasks behind one value, with what each contributes. */
export function metricTasks(facts: OutcomeFacts, id: MetricId, f: MetricFilter): MetricTasks {
  const samples = samplesOf(id, index(facts), f);
  const tasks = new Map(facts.tasks.map((t) => [t.id, t]));
  const by = new Map<string, Sample[]>();
  for (const s of samples) push(by, s.taskId, s);
  return {
    id,
    ...valueOf(id, samples),
    items: [...by].map(([taskId, xs]) => {
      const t = tasks.get(taskId)!;
      return {
        taskId,
        projectId: t.projectId,
        key: t.key,
        title: t.title,
        state: t.state,
        value: valueOf(id, xs).value!,
        samples: xs.length,
      };
    }),
  };
}
