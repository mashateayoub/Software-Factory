import { describe, expect, it } from 'vitest';
import { executionReport, tasksAtOnce } from '@factory/orchestration';
import {
  CORRECT_MATH,
  approve,
  changesRequired,
  createHarness,
  implReport,
  multiplyTask,
} from '../support/harness.js';

describe('execution report of a project', () => {
  it('adds up usage, repairs and findings, and lists each decision of a person', async () => {
    let reviews = 0;
    const h = await createHarness({
      implement: (req) => ({
        edits: [{ path: 'src/math.js', content: `${CORRECT_MATH}// ${req.executionId}\n` }],
        structuredOutput: implReport(),
        usage: { source: 'reported', inputTokens: 100, outputTokens: 10, costUsd: 0.5 },
      }),
      review: (req) => ({
        structuredOutput: reviews++ === 0 ? changesRequired() : approve(req.acceptanceCriteria),
        usage: { source: 'reported', inputTokens: 20, outputTokens: 5, costUsd: undefined },
      }),
    });
    const t = await h.service.createTask(multiplyTask(h.projectId), 'owner');
    await h.service.runNow(t.id);
    const [first] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    await h.service.decideApproval(first!.id, 'reject', 'owner', 'use another name');
    await h.service.retryTask(t.id, 'owner', 'again');

    const r = await h.service.projectReport(h.projectId);
    const used = (await h.service.projectUsage(h.projectId)).usage;
    expect(r.totals).toMatchObject({
      executions: used.executions,
      costUsd: used.costUsd,
      tokens: used.tokens,
      tasks: 1,
      completedTasks: 0,
      failedExecutions: 0,
      tasksAtOnce: 1,
    });
    // Two implementations with a cost; the reviewer reports none, which is said and not counted as zero.
    expect(r.usage.find((l) => l.mode === 'implement')).toMatchObject({ executions: 2, costUsd: 1 });
    expect(r.usage.find((l) => l.mode === 'review')).toMatchObject({ costUsd: null, tokens: 50 });
    expect(r.tasks[0]).toMatchObject({
      key: t.key,
      runs: 2,
      findings: { [changesRequired().findings[0]!.severity]: 1 },
    });
    expect(r.tasks[0]!.repairs).toBeGreaterThanOrEqual(1);
    expect(r.decisions.map((d) => [d.actor, d.what, d.subject, d.note])).toEqual([
      ['owner', 'rejected a change', t.key, 'use another name'],
      ['owner', 'retried a task', t.key, 'again'],
    ]);
    expect(r.auditTruncated).toBe(false);
    expect((await executionReport(h.store, h.projectId, 3)).auditTruncated).toBe(true);
    await expect(h.service.projectReport('00000000-0000-4000-8000-000000000000')).rejects.toThrow(
      /not found/,
    );
  });

  it('names the exceptions a person made: weaker tests, a cancelled task, new knowledge', async () => {
    const h = await createHarness({ implement: () => ({}), review: () => ({}) });
    const t = await h.service.createTask(multiplyTask(h.projectId), 'owner');
    const tests = ['removed: test/math.test.js'];
    await h.store.updateTask(t.id, { weakenedTests: tests });
    await h.service.acceptWeakenedTests(t.id, 'owner', { tests, reason: 'the feature is gone' });
    await h.service.cancelTask(t.id, 'owner');
    await h.service.createKnowledge(
      h.projectId,
      { kind: 'convention', title: 'Names', body: 'Use short names.' },
      'owner',
    );
    const { decisions } = await h.service.projectReport(h.projectId);
    expect(decisions.map((d) => [d.what, d.subject])).toEqual([
      ['accepted removed or weakened tests', t.key],
      ['cancelled a task', t.key],
      ['added project knowledge', 'Names'],
    ]);
    expect(decisions[0]!.note).toBe('the feature is gone');
  });

  it('counts the tasks that were worked on at once, not the agents of one task', () => {
    const run = (taskId: string | null, from: number, to: number | null) => ({
      taskId,
      startedAt: new Date(from * 1000).toISOString(),
      finishedAt: to === null ? null : new Date(to * 1000).toISOString(),
    });
    expect(tasksAtOnce([run('a', 0, 5), run('a', 1, 4), run('b', 5, 9), run(null, 0, 9)])).toBe(1);
    expect(tasksAtOnce([run('a', 0, 5), run('a', 1, 4), run('b', 4, 9), run('c', 8, 9)])).toBe(2);
    // Still running: no end yet.
    expect(tasksAtOnce([run('a', 0, null), run('b', 1, null)])).toBe(2);
    // Over within the same millisecond, hours before the other.
    expect(tasksAtOnce([run('a', 0, 0), run('b', 3600, 3700)])).toBe(1);
    expect(tasksAtOnce([])).toBe(0);
  });

  it('does not count a time that runs backwards, and says how many it left out', async () => {
    const h = await createHarness({
      implement: () => ({
        edits: [{ path: 'src/math.js', content: CORRECT_MATH }],
        structuredOutput: implReport(),
      }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const t = await h.service.createTask(multiplyTask(h.projectId), 'owner');
    await h.service.runNow(t.id);
    const list = h.store.listExecutions.bind(h.store);
    h.store.listExecutions = async (id) =>
      (await list(id)).map((e) =>
        e.mode === 'implement' ? { ...e, startedAt: '2999-01-01T00:00:00.000Z' } : e,
      );
    const { totals } = await h.service.projectReport(h.projectId);
    expect(totals.untimedExecutions).toBe(1);
    expect(totals.minutes).toBeGreaterThanOrEqual(0);
  });
});
