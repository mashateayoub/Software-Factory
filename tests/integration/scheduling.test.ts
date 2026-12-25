import { describe, expect, it } from 'vitest';
import { JobWorker } from '@factory/orchestration';
import type { AgentExecutionRequest } from '@factory/contracts';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

/** Each task writes a file chosen by its title, so different tasks produce different changes. */
const writesFor = (req: AgentExecutionRequest) => {
  const spec = req.taskSpecification;
  if (spec.includes('Docs'))
    return { edits: [{ path: 'docs/guide.md', content: '# guide\n' }], structuredOutput: implReport() };
  if (spec.includes('Extra'))
    return {
      edits: [{ path: 'src/extra.js', content: 'export const extra = 1;\n' }],
      structuredOutput: implReport(),
    };
  return {
    edits: [
      { path: 'src/math.js', content: CORRECT_MATH },
      { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
    ],
    structuredOutput: implReport(),
  };
};
const harness = (opts: { usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number } } = {}) =>
  createHarness({
    implement: (req) => ({ ...writesFor(req), ...(opts.usage ? { usage: opts.usage } : {}) }),
    review: (req) => ({
      structuredOutput: approve(req.acceptanceCriteria),
      ...(opts.usage ? { usage: opts.usage } : {}),
    }),
  });

const spec = (title: string, allowedPaths: string[], extra: Record<string, unknown> = {}) => ({
  title,
  objective: `${title}: do the work`,
  acceptanceCriteria: ['done'],
  allowedPaths,
  ...extra,
});

async function approveAndMerge(h: Harness, taskId: string) {
  const [a] = await h.service.listApprovals({ taskId, status: 'pending' });
  await h.service.decideApproval(a!.id, 'approve', 'alice', null);
  return h.service.mergeNow(taskId, 'alice');
}

describe('M4 scheduling', () => {
  it('creates a task graph in dependency order and rejects cycles before creating anything', async () => {
    const h = await harness();
    const tasks = await h.service.createTaskGraph(
      h.projectId,
      {
        tasks: [
          { ref: 'ui', ...spec('UI', ['src/ui/**']), dependsOn: ['api'] },
          { ref: 'docs', ...spec('Docs', ['docs/**']) },
          { ref: 'api', ...spec('API', ['src/api/**']), dependsOn: ['db'] },
          { ref: 'db', ...spec('DB', ['src/db/**']) },
        ],
      },
      'pm',
    );
    expect(tasks.map((t) => [t.ref, t.task.key, t.task.state])).toEqual([
      ['docs', 'TASK-001', 'READY'],
      ['db', 'TASK-002', 'READY'],
      ['api', 'TASK-003', 'BLOCKED'],
      ['ui', 'TASK-004', 'BLOCKED'],
    ]);
    const byRef = Object.fromEntries(tasks.map((t) => [t.ref, t.task]));
    expect(byRef.ui!.dependsOn).toEqual([byRef.api!.id]);

    await expect(
      h.service.createTaskGraph(
        h.projectId,
        {
          tasks: [
            { ref: 'a', ...spec('A', ['a/**']), dependsOn: ['c'] },
            { ref: 'b', ...spec('B', ['b/**']), dependsOn: ['a'] },
            { ref: 'c', ...spec('C', ['c/**']), dependsOn: ['b'] },
          ],
        },
        'pm',
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: { cycle: ['a', 'c', 'b', 'a'] } });
    await expect(
      h.service.createTaskGraph(
        h.projectId,
        { tasks: [{ ref: 'x', ...spec('X', ['x/**']), dependsOn: ['nope'] }] },
        'pm',
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await h.service.listTasks({ projectId: h.projectId })).toHaveLength(4); // nothing partial
  });

  it('defers a task whose file scope overlaps an owner until the owner is merged; disjoint work proceeds', async () => {
    const h = await harness();
    const owner = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(owner.id)).state).toBe('APPROVAL_PENDING');

    const overlapping = await h.service.createTask(
      multiplyTask(h.projectId, { title: 'Extra', allowedPaths: ['src/**'] }),
      'test',
    );
    await expect(h.service.runNow(overlapping.id)).rejects.toMatchObject({
      code: 'WORKSPACE_LOCKED',
      details: { deferred: true, conflicts: [{ key: 'TASK-001', state: 'APPROVAL_PENDING' }] },
    });
    expect((await h.service.getTask(overlapping.id)).state).toBe('READY');

    const disjoint = await h.service.createTask(
      spec('Docs', ['docs/**'], { projectId: h.projectId }),
      'test',
    );
    expect((await h.service.runNow(disjoint.id)).state).toBe('APPROVAL_PENDING');

    // Through the worker, deferral requeues the job without using an attempt.
    await h.service.enqueueRun(overlapping.id, 'alice');
    const worker = new JobWorker(h.store, h.orchestrator, { owner: 'w1', deferMs: 60_000 });
    const job = await h.store.claimJob('w1', 60_000);
    await worker.process(job!);
    const requeued = await h.store.getJob(job!.id);
    expect(requeued).toMatchObject({ status: 'queued', attempts: 0 });
    expect(Date.parse(requeued!.runAfter)).toBeGreaterThan(Date.now() + 30_000);
    const audit = await h.store.listAudit({ taskId: overlapping.id, limit: 100 });
    expect(audit.some((e) => e.type === 'job.deferred')).toBe(true);

    expect((await approveAndMerge(h, owner.id)).state).toBe('COMPLETED');
    expect((await h.service.runNow(overlapping.id)).state).toBe('APPROVAL_PENDING');
  });

  it('auto-run starts READY tasks and dependents released by a merge', async () => {
    const h = await harness();
    await h.service.updateProject(h.projectId, { scheduling: { autoRun: true } }, 'lead');
    const graph = await h.service.createTaskGraph(
      h.projectId,
      {
        tasks: [
          { ref: 'core', ...spec('Core', ['src/**', 'test/**']) },
          { ref: 'extra', ...spec('Extra', ['src/**']), dependsOn: ['core'] },
        ],
      },
      'pm',
    );
    const [core, extra] = graph.map((g) => g.task);
    const worker = new JobWorker(h.store, h.orchestrator, { owner: 'w1' });
    const first = await h.store.claimJob('w1', 60_000);
    expect(first?.taskId).toBe(core!.id); // auto-enqueued on creation
    expect(await h.store.claimJob('w1', 60_000)).toBeNull(); // dependent not started
    await worker.process(first!);
    expect((await h.service.getTask(core!.id)).state).toBe('APPROVAL_PENDING');

    expect((await approveAndMerge(h, core!.id)).state).toBe('COMPLETED');
    const released = await h.store.claimJob('w1', 60_000);
    expect(released?.taskId).toBe(extra!.id); // released and auto-enqueued by the merge
    await worker.process(released!);
    expect((await h.service.getTask(extra!.id)).state).toBe('APPROVAL_PENDING');
  });

  it('enforces project budgets in tokens and USD, capping each execution at what remains', async () => {
    const h = await harness({ usage: { inputTokens: 60, outputTokens: 20, costUsd: 0.02 } });
    await h.service.updateProject(h.projectId, { budget: { tokens: 200, usd: 0.05 } }, 'lead');
    const first = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(first.id)).state).toBe('APPROVAL_PENDING'); // 160 tokens, $0.04
    expect(h.implementer.requests[0]!.maxBudgetUsd).toBeCloseTo(0.05);
    expect(h.reviewer.requests[0]!.maxBudgetUsd).toBeCloseTo(0.03);
    expect(await h.service.projectUsage(h.projectId)).toMatchObject({
      usage: { tokens: 160, executions: 2 },
    });

    await approveAndMerge(h, first.id);
    const second = await h.service.createTask(spec('Extra', ['src/**'], { projectId: h.projectId }), 'test');
    const stopped = await h.service.runNow(second.id); // implement runs ($0.06, 240 tokens), review is refused
    expect(stopped.state).toBe('BUDGET_EXHAUSTED');
    const audit = await h.store.listAudit({ taskId: second.id, limit: 100 });
    expect(audit.find((e) => e.type === 'budget.exhausted')?.payload).toMatchObject({
      blockedMode: 'review',
    });

    await h.service.updateProject(h.projectId, { budget: { usd: 1 } }, 'lead');
    await h.service.retryTask(second.id, 'lead', 'budget raised');
    expect((await h.service.runNow(second.id)).state).toBe('APPROVAL_PENDING');
  });

  it('a retry starts the new run by itself when the project has auto-run on, and only then', async () => {
    const h = await harness();
    for (const autoRun of [false, true]) {
      await h.service.updateProject(h.projectId, { scheduling: { autoRun: false } }, 'lead');
      const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
      await h.service.runNow(task.id);
      const [approval] = await h.store.listApprovals({ status: 'pending' });
      await h.service.decideApproval(approval!.id, 'reject', 'lead', 'again');
      await h.service.updateProject(h.projectId, { scheduling: { autoRun } }, 'lead');
      await h.service.retryTask(task.id, 'lead');
      const started = (await h.store.listAudit({ taskId: task.id, limit: 100 })).filter(
        (e) => e.type === 'job.enqueued' && e.payload.reason === 'retry',
      );
      expect(started).toHaveLength(autoRun ? 1 : 0);
    }
  });

  it('changing one project setting leaves the others untouched', async () => {
    const h = await harness();
    await h.service.updateProject(h.projectId, { scheduling: { autoRun: true } }, 'lead');
    await h.service.updateProject(h.projectId, { budget: { usd: 3 } }, 'lead');
    expect(await h.service.getProject(h.projectId)).toMatchObject({
      scheduling: { autoRun: true },
      budget: { usd: 3 },
      sandbox: { mode: 'host' },
    });
    await h.service.updateProject(h.projectId, { scheduling: { autoRun: false } }, 'lead');
    expect((await h.service.getProject(h.projectId)).budget).toEqual({ usd: 3 });
  });
});
