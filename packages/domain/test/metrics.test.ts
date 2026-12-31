import { describe, expect, it } from 'vitest';
import type { MetricId, OutcomeQuery } from '@factory/contracts';
import {
  bucketOf,
  metricTasks,
  outcomeReport,
  reviewFact,
  type EventFact,
  type ExecutionFact,
  type OutcomeFacts,
  type TaskFact,
} from '../src/index.js';

/*
 * A small history with answers worked out by hand. All on 2026-01-05 (a Monday) unless noted.
 *   T1  merged at first pass, Claude implements, Codex reviews
 *   T2  three runs like TASK-009: two retries by a person, three repairs, one of which worked
 *   T3  cancelled
 *   T4  interrupted once, resumed, merged on 2026-01-13 (the week after)
 *   T5  failed: the provider broke down
 *   T6  still open
 *   T7  done by the mock provider
 *   T8  written by the factory itself
 */
const at = (time: string, day = '05') => `2026-01-${day}T${time}:00.000Z`;
const task = (id: string, x: Partial<TaskFact> = {}): TaskFact => ({
  id,
  projectId: 'p1',
  key: id,
  title: id,
  kind: 'feature',
  risk: 'low',
  role: 'backend-engineer',
  state: 'COMPLETED',
  createdAt: at('08:00'),
  generated: false,
  ...x,
});
let n = 0;
const exec = (taskId: string, x: Partial<ExecutionFact> = {}): ExecutionFact => ({
  id: `e${++n}`,
  taskId,
  provider: 'claude-code',
  version: '1',
  mode: 'implement',
  runNumber: 1,
  cycle: 0,
  status: 'succeeded',
  errorCode: null,
  startedAt: at('09:00'),
  costUsd: 0.5,
  tokens: 100,
  model: 'opus',
  effort: 'high',
  prompts: ['mode.implement@1'],
  ...x,
});
const codexReview = (taskId: string, x: Partial<ExecutionFact> = {}) =>
  exec(taskId, {
    provider: 'codex',
    mode: 'review',
    costUsd: null,
    tokens: 1000,
    model: null,
    effort: null,
    prompts: ['mode.review@1', 'review.rubric@2'],
    ...x,
  });
const event = (taskId: string, type: string, time: string, x: Partial<EventFact> = {}): EventFact => ({
  taskId,
  type,
  at: time.includes('T') ? time : at(time),
  actor: 'orchestrator',
  to: null,
  newRun: null,
  job: null,
  ...x,
});
const moved = (taskId: string, to: string, time: string, x: Partial<EventFact> = {}) =>
  event(taskId, 'task.transitioned', time, { to, ...x });
const review = (e: ExecutionFact, severities: string[], verdicts: string[] = []) =>
  reviewFact(
    { taskId: e.taskId, executionId: e.id, runNumber: e.runNumber, cycle: e.cycle, at: e.startedAt },
    severities.map((severity, i) => ({ id: `F${i}`, severity: severity as 'high' })),
    verdicts.length ? verdicts.map((v, i) => ({ findingId: `F${i}`, verdict: v as 'refuted' })) : null,
  );

const r1 = codexReview('T1');
const r2 = [
  codexReview('T2', { cycle: 0 }),
  codexReview('T2', { cycle: 1 }),
  codexReview('T2', { runNumber: 2, cycle: 1 }),
  codexReview('T2', { runNumber: 3, cycle: 1 }),
];
const r4 = codexReview('T4');
const FACTS: OutcomeFacts = {
  tasks: [
    task('T1'),
    task('T2', { kind: 'fix', risk: 'high' }),
    task('T3', { state: 'CANCELLED' }),
    task('T4', { projectId: 'p2' }),
    task('T5', { state: 'FAILED' }),
    task('T6', { state: 'EXECUTING' }),
    task('T7'),
    task('T8', { generated: true }),
  ],
  executions: [
    exec('T1'),
    r1,
    exec('T2'),
    exec('T2', { cycle: 1 }),
    exec('T2', { runNumber: 2, cycle: 0 }),
    exec('T2', { runNumber: 2, cycle: 1, prompts: ['mode.implement@2'] }),
    exec('T2', { runNumber: 3, cycle: 0 }),
    exec('T2', { runNumber: 3, cycle: 1 }),
    ...r2,
    exec('T3', { status: 'cancelled', errorCode: 'EXECUTION_CANCELLED', costUsd: null, tokens: null }),
    exec('T4', { status: 'failed', errorCode: 'EXECUTION_INTERRUPTED', costUsd: null, tokens: null }),
    exec('T4', { provider: 'codex', costUsd: null, tokens: 400, startedAt: at('09:00', '13') }),
    r4,
    exec('T5', { status: 'failed', errorCode: 'PROVIDER_PROCESS_FAILED', costUsd: null, tokens: null }),
    exec('T6', { status: 'running', costUsd: null, tokens: null }),
    exec('T7', { provider: 'mock' }),
  ],
  reviews: [
    review(r1, []),
    review(r2[0]!, ['high', 'medium', 'low'], ['confirmed', 'refuted']),
    review(r2[1]!, ['medium'], ['confirmed']),
    review(r2[2]!, ['medium'], ['confirmed']),
    review(r2[3]!, ['medium', 'low'], ['refuted']), // nothing left that blocks: this repair worked
    review(r4, ['low']),
  ],
  events: [
    event('T1', 'job.enqueued', '08:30'),
    moved('T1', 'ASSIGNED', '09:00'),
    event('T1', 'merge.started', '10:00'),
    moved('T1', 'COMPLETED', '11:00'),
    event('T2', 'job.enqueued', '08:10'),
    moved('T2', 'ASSIGNED', '09:00'),
    moved('T2', 'REWORK_REQUIRED', '09:10'),
    event('T2', 'task.escalated', '09:20'),
    moved('T2', 'BLOCKED', '09:20'),
    moved('T2', 'READY', '10:00', { actor: 'ada', newRun: 2 }),
    event('T2', 'job.enqueued', '10:00', { actor: 'ada' }),
    moved('T2', 'ASSIGNED', '10:20'),
    moved('T2', 'READY', '11:00', { actor: 'ada', newRun: 3 }),
    event('T2', 'job.enqueued', '11:00', { actor: 'ada' }),
    moved('T2', 'ASSIGNED', '11:10'),
    event('T2', 'merge.started', '12:30'),
    event('T2', 'merge.conflict', '12:31'),
    moved('T2', 'COMPLETED', '13:00'),
    moved('T3', 'ASSIGNED', '09:00'),
    moved('T3', 'CANCELLED', '09:30', { actor: 'ada' }),
    event('T4', 'job.enqueued', '09:00'),
    moved('T4', 'ASSIGNED', '09:05'),
    event('T4', 'merge.started', at('09:00', '13')),
    moved('T4', 'COMPLETED', at('09:05', '13')),
    moved('T5', 'ASSIGNED', '09:00'),
    moved('T5', 'FAILED', '09:15'),
    moved('T6', 'ASSIGNED', '09:00'),
    moved('T7', 'ASSIGNED', '09:00'),
    moved('T7', 'COMPLETED', '09:01'),
    moved('T8', 'ASSIGNED', '09:00'),
    moved('T8', 'COMPLETED', '09:01'),
  ],
};
const MIN = 60_000;
const report = (q: OutcomeQuery = {}) => {
  const r = outcomeReport(FACTS, q);
  return { ...r, of: (id: MetricId) => r.metrics.find((m) => m.id === id)! };
};

describe('outcome metrics, against answers worked out by hand', () => {
  const all = report();
  it.each<[MetricId, number, number, number]>([
    // T1 180, T2 300, T4 11,585 minutes
    ['lead_time', 300 * MIN, 3, 3],
    // T1 120, T2 240, T4 11,520 minutes
    ['cycle_time', 240 * MIN, 3, 3],
    // T1 30; T2 50, 20, 10; T4 5 minutes
    ['queue_time', 20 * MIN, 5, 3],
    // T1 T2 T4 of T1 T2 T4 T5
    ['completion_rate', 3 / 4, 4, 4],
    // T1 and T4
    ['first_pass_rate', 2 / 4, 4, 4],
    // T2: 3, the others 0
    ['repair_cycles', 3 / 4, 4, 4],
    // the third repair of T2
    ['repair_success_rate', 1 / 3, 3, 1],
    // T5, of 1+1 (T1), 6+4 (T2), 1+1 (T4), 1 (T5)
    ['provider_failure_rate', 1 / 15, 15, 4],
    // 0, 3, 1, 1, 2, 1
    ['findings_per_review', 8 / 6, 6, 3],
    // 2 of 5 verdicts
    ['refuted_rate', 2 / 5, 5, 1],
    // T2
    ['human_intervention_rate', 1 / 4, 4, 4],
    ['merge_conflict_rate', 1 / 3, 3, 3],
    // T1 0.5, T2 3; T4 has no price at all and is not counted as free
    ['cost_per_merged_task', 1.75, 2, 2],
    // T1 1,100; T2 4,600; T4 1,400
    ['tokens_per_merged_task', 1_400, 3, 3],
  ])('%s', (id, value, n, tasks) => {
    const m = all.of(id);
    expect(m.value).toBeCloseTo(value, 10);
    expect({ n: m.n, tasks: m.tasks }).toEqual({ n, tasks });
  });

  it('shows findings by severity', () => {
    expect(all.of('findings_per_review').parts).toEqual({
      critical: 0,
      high: 1 / 6,
      medium: 4 / 6,
      low: 3 / 6,
      info: 0,
    });
  });

  it('says which part of the work a cost covers', () => {
    // known: 1 of T1, 6 of T2. Without a price: 5 reviews and 1 implementation by Codex, 1 interrupted.
    expect(all.of('cost_per_merged_task').coverage).toEqual({
      known: 7,
      total: 15,
      missing: { codex: 7, 'claude-code': 1 },
    });
  });

  it('counts apart what is no measure of quality', () => {
    expect(all.separate).toEqual({
      cancelledTasks: 1,
      openTasks: 1,
      generatedTasks: 1,
      mockTasks: 1,
      runningExecutions: 1,
      cancelledExecutions: 1,
      interruptedExecutions: 1,
      rateLimitedExecutions: 0,
    });
    // Only on request, and then nothing else.
    expect(report({ provider: 'mock' }).of('lead_time')).toMatchObject({ n: 1, value: 61 * MIN });
  });

  it('is empty, not zero, without data', () => {
    const none = outcomeReport({ tasks: [], executions: [], reviews: [], events: [] }, { by: 'kind' });
    expect(none.metrics.every((m) => m.value === null && m.n === 0 && m.tasks === 0)).toBe(true);
    expect(none.slices).toEqual([]);
  });
});

describe('slices of outcome metrics', () => {
  const lead = (q: OutcomeQuery) => report(q).of('lead_time').tasks;
  it('filters by the task and by who did the work', () => {
    expect(lead({ project: 'p2' })).toBe(1);
    expect(lead({ kind: 'fix' })).toBe(1);
    expect(lead({ risk: 'high' })).toBe(1);
    // A task belongs to who implemented it: Codex implemented T4 and only reviewed the others.
    expect(lead({ provider: 'codex' })).toBe(1);
    expect(lead({ provider: 'codex', mode: 'review' })).toBe(3);
    expect(lead({ role: 'independent-reviewer' })).toBe(3);
    expect(lead({ model: 'opus', effort: 'high' })).toBe(3); // T4's interrupted execution was Claude's
    expect(lead({ prompt: 'mode.implement@2' })).toBe(1);
    expect(lead({ prompt: 'review.rubric@2' })).toBe(3);
  });

  it('counts reviews for the reviewer, and failures for whoever failed', () => {
    expect(report({ provider: 'codex' }).of('findings_per_review').n).toBe(6);
    expect(report({ provider: 'claude-code' }).of('findings_per_review').n).toBe(0);
    expect(report({ provider: 'codex' }).of('provider_failure_rate')).toMatchObject({ value: 0, n: 7 });
    expect(report({ provider: 'claude-code' }).of('provider_failure_rate')).toMatchObject({
      n: 8,
      value: 1 / 8,
    });
  });

  it('leaves a run that hit its budget out of the failure rate', () => {
    const facts = {
      ...FACTS,
      executions: [
        ...FACTS.executions,
        exec('T1', { status: 'budget_exhausted', errorCode: 'BUDGET_EXHAUSTED' }),
      ],
    };
    const rate = outcomeReport(facts, {}).metrics.find((m) => m.id === 'provider_failure_rate')!;
    expect(rate).toMatchObject({ value: 1 / 15, n: 15 });
  });

  it('does not take a request to merge for a request for a run', () => {
    const facts = {
      ...FACTS,
      events: [
        event('T6', 'job.enqueued', '07:00', { job: 'merge_task' }),
        event('T6', 'job.enqueued', '08:50', { job: 'run_task' }),
        moved('T6', 'ASSIGNED', '09:00'),
      ],
    };
    const queue = outcomeReport(facts, {}).metrics.find((m) => m.id === 'queue_time')!;
    expect(queue).toMatchObject({ value: 10 * MIN, n: 1 });
  });

  it('limits usage to a mode when one is given', () => {
    expect(report({ mode: 'review' }).of('tokens_per_merged_task').value).toBe(1_000); // 1,000 4,000 1,000
  });

  it('cuts by time, and shows a trend in the same buckets', () => {
    const later = report({ from: at('00:00', '12') });
    expect(later.of('lead_time')).toMatchObject({ n: 1 });
    expect(report({ to: at('11:00') }).of('lead_time').n).toBe(0); // T1 ended exactly then
    expect(report({ bucket: 'week' }).of('completion_rate').trend).toEqual([
      { from: at('00:00', '05'), value: 2 / 3, n: 3, tasks: 3 },
      { from: at('00:00', '12'), value: 1, n: 1, tasks: 1 },
    ]);
    expect(bucketOf('2026-03-01T23:59:00Z', 'week')).toBe('2026-02-23T00:00:00.000Z');
    expect(bucketOf('2026-03-31T23:59:00Z', 'month')).toBe('2026-03-01T00:00:00.000Z');
  });

  it('compares the values of one dimension', () => {
    const slices = (by: OutcomeQuery['by']) => report({ by }).slices!.map((s) => s.key);
    expect(slices('project')).toEqual(['p1', 'p2']);
    expect(slices('provider')).toEqual(['claude-code', 'codex']);
    expect(slices('kind')).toEqual(['feature', 'fix']);
    expect(slices('risk')).toEqual(['high', 'low']);
    expect(slices('mode')).toEqual(['implement', 'review']);
    expect(slices('role')).toEqual(['backend-engineer', 'independent-reviewer']);
    expect(slices('model')).toEqual(['default', 'opus']);
    expect(slices('effort')).toEqual(['default', 'high']);
    expect(slices('prompt')).toEqual([
      'mode.implement@1',
      'mode.implement@2',
      'mode.review@1',
      'review.rubric@2',
    ]);
    const fix = report({ by: 'kind' }).slices!.find((s) => s.key === 'fix')!;
    expect(fix.metrics).toEqual(report({ kind: 'fix' }).metrics);
  });
});

describe('the tasks behind a number', () => {
  it('are the ones it was computed from', () => {
    const r = report({ provider: 'claude-code' });
    for (const m of r.metrics) {
      const t = metricTasks(FACTS, m.id, { provider: 'claude-code' });
      expect({ value: t.value, n: t.n, tasks: t.tasks }).toEqual({ value: m.value, n: m.n, tasks: m.tasks });
      expect(t.items).toHaveLength(m.tasks);
      expect(t.items.reduce((s, i) => s + i.samples, 0)).toBe(m.n);
    }
    expect(metricTasks(FACTS, 'repair_cycles', {}).items.find((i) => i.key === 'T2')).toMatchObject({
      value: 3,
      samples: 1,
    });
  });
});
