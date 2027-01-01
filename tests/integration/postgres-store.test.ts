import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import { resolve } from 'node:path';
import type { Deployment, Release } from '@factory/contracts';
import { JobWorker, makeEvent, type SubjectJob } from '@factory/orchestration';
import { GhCliPullRequestHost } from '@factory/workspace-manager';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  changesRequired,
  createHarness,
  implReport,
  multiplyTask,
} from '../support/harness.js';
import { createEvaluation, request } from '../support/evaluation.js';

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = enabled ? new PrismaClient() : (undefined as unknown as PrismaClient);
const writesCorrect = {
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
};

describe.skipIf(!enabled)('vertical slice on PostgreSQL (PrismaFactoryStore)', () => {
  afterAll(async () => prisma.$disconnect());
  // Jobs are claimed oldest-first from one table: start every test with an empty queue (test schema only).
  beforeEach(async () => {
    await prisma.job.deleteMany({});
  });

  it('persists the full slice, including a repair cycle, findings and audit trail', async () => {
    const store = new PrismaFactoryStore(prisma);
    const h = await createHarness({
      store,
      implement: () => writesCorrect,
      review: (req, i) => ({
        structuredOutput: i === 0 ? changesRequired() : approve(req.acceptanceCriteria),
      }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const done = await h.service.runNow(task.id);
    expect(done.state).toBe('APPROVAL_PENDING');
    expect(done.reviewCycles).toBe(1);
    const d = await h.service.taskDetail(task.id);
    expect(d.executions.map((e) => e.mode)).toEqual(['implement', 'review', 'verify', 'implement', 'review']);
    expect(d.reviews[0]!.verification).toEqual([
      expect.objectContaining({ findingId: 'FINDING-001', verdict: 'confirmed' }),
    ]);
    const verified = await prisma.reviewFinding.findMany({ where: { review: { taskId: task.id } } });
    expect(verified.map((f) => f.verification)).toEqual(['confirmed']);
    expect(d.reviews.map((r) => r.review.verdict)).toEqual(['changes_required', 'approved']);
    const findings = await prisma.reviewFinding.findMany({ where: { review: { taskId: task.id } } });
    expect(findings.map((f) => f.severity)).toEqual(['high']);
    expect(d.audit.filter((e) => e.type === 'task.transitioned').at(-1)?.payload.to).toBe('APPROVAL_PENDING');
    // Stale compare-and-set is rejected (no lost updates).
    await expect(store.transitionTask(task.id, 'READY', 'ASSIGNED', d.audit[0]!)).rejects.toThrow(
      /expected READY/,
    );
    // Approval decision persisted.
    await h.service.decideApproval(d.approvals[0]!.id, 'approve', 'alice', null);
    expect((await store.getTask(task.id))?.state).toBe('APPROVED');

    // Merge through a durable merge_task job: MERGING → MERGED → COMPLETED, evidence persisted.
    await h.service.enqueueMerge(task.id, 'alice');
    const job = await store.claimJob('w-merge', 60_000);
    expect(job?.type).toBe('merge_task');
    await new JobWorker(store, h.orchestrator, { owner: 'w-merge' }).process(job!);
    const merged = await store.getTask(task.id);
    expect(merged).toMatchObject({ state: 'COMPLETED', worktreePath: null });
    const step = await store.getStep(task.id, 1, 'merge', 0);
    expect(step?.output).toMatchObject({ via: 'fast-forward:checkout-fast-forward' });
  });

  it('job leases: concurrent claimers never get the same job; expired leases are reclaimable', async () => {
    const store = new PrismaFactoryStore(prisma);
    const h = await createHarness({
      store,
      implement: () => writesCorrect,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const t1 = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const t2 = await h.service.createTask(multiplyTask(h.projectId, { title: 'second' }), 'test');
    const j1 = await h.service.enqueueRun(t1.id, 'test');
    const j2 = await h.service.enqueueRun(t2.id, 'test');
    expect((await h.service.enqueueRun(t1.id, 'test')).id).toBe(j1.id);
    const ours = new Set([j1.id, j2.id]);
    // Other suites may leave queued jobs; claim until we have ours, each claimer distinct.
    const claimed: string[] = [];
    for (let i = 0; i < 20 && claimed.filter((id) => ours.has(id)).length < 2; i++) {
      const [a, b] = await Promise.all([store.claimJob('w-a', 50), store.claimJob('w-b', 50)]);
      if (a && b) expect(a.id).not.toBe(b.id);
      for (const j of [a, b]) if (j) claimed.push(j.id);
    }
    expect(claimed.filter((id) => ours.has(id)).sort()).toEqual([...ours].sort());
    await new Promise((r) => setTimeout(r, 120)); // let the 50ms leases expire
    const reclaimed = await store.claimJob('w-c', 60_000);
    expect(reclaimed).not.toBeNull();
    expect(reclaimed!.attempts).toBeGreaterThanOrEqual(2);
    // A worker can finish the reclaimed job: runTask is resumable/idempotent.
    if (ours.has(reclaimed!.id)) {
      await new JobWorker(store, h.orchestrator, { owner: 'w-c' }).process(reclaimed!);
      expect((await store.getJob(reclaimed!.id))?.status).toBe('succeeded');
    }
    // Leave no claimable jobs behind for other workers sharing this database.
    await prisma.job.updateMany({
      where: { id: { in: [...ours] }, status: { in: ['queued', 'running'] } },
      data: { status: 'cancelled', leaseOwner: null },
    });
  });
});

describe.skipIf(!enabled)('pull-request integration on PostgreSQL', () => {
  afterAll(async () => prisma.$disconnect());
  // Jobs are claimed oldest-first from one table: start every test with an empty queue (test schema only).
  beforeEach(async () => {
    await prisma.job.deleteMany({});
  });

  it('persists the integration config and the pull request on the task', async () => {
    const store = new PrismaFactoryStore(prisma);
    const h = await createHarness({
      store,
      implement: () => writesCorrect,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
      withRemote: true,
      integration: { mode: 'pull-request', remote: 'origin', draft: false },
      pullRequests: new GhCliPullRequestHost({ ghPath: resolve('tests/fixtures/bin/fake-gh.mjs') }),
    });
    expect((await store.getProject(h.projectId))?.integration).toEqual({
      mode: 'pull-request',
      remote: 'origin',
      draft: false,
      requiredChecks: [],
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const [approval] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });
    await h.service.decideApproval(approval!.id, 'approve', 'alice', null);
    await h.service.mergeNow(task.id, 'alice');
    expect(await store.getTask(task.id)).toMatchObject({
      state: 'MERGING',
      pullRequestNumber: 1,
      pullRequestUrl: 'https://github.example/acme/tiny/pull/1',
    });
  });
});

describe.skipIf(!enabled)('M4 scheduling on PostgreSQL', () => {
  afterAll(async () => prisma.$disconnect());
  // Jobs are claimed oldest-first from one table: start every test with an empty queue (test schema only).
  beforeEach(async () => {
    await prisma.job.deleteMany({});
  });

  it('aggregates project usage, persists settings and defers jobs without using attempts', async () => {
    const store = new PrismaFactoryStore(prisma);
    const h = await createHarness({
      store,
      implement: () => ({ ...writesCorrect, usage: { inputTokens: 100, outputTokens: 10, costUsd: 0.015 } }),
      review: (req) => ({
        structuredOutput: approve(req.acceptanceCriteria),
        usage: { inputTokens: 40, outputTokens: 5, costUsd: 0.005 },
      }),
    });
    await h.service.updateProject(
      h.projectId,
      { scheduling: { autoRun: false }, budget: { usd: 5, tokens: 10_000 } },
      'lead',
    );
    expect(await store.getProject(h.projectId)).toMatchObject({
      scheduling: { autoRun: false },
      budget: { usd: 5, tokens: 10_000 },
    });
    const owner = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(owner.id);
    const usage = await store.projectUsage(h.projectId);
    expect(usage).toMatchObject({ tokens: 155, executions: 2 });
    expect(usage.costUsd).toBeCloseTo(0.02);

    const waiting = await h.service.createTask(multiplyTask(h.projectId, { title: 'Other' }), 'test');
    await h.service.enqueueRun(waiting.id, 'alice');
    const job = await store.claimJob('w-defer', 60_000);
    await new JobWorker(store, h.orchestrator, { owner: 'w-defer', deferMs: 60_000 }).process(job!);
    expect(await store.getJob(job!.id)).toMatchObject({ status: 'queued', attempts: 0 });
    expect((await store.getTask(waiting.id))?.state).toBe('READY');
  });
});

describe.skipIf(!enabled)('M6 knowledge on PostgreSQL', () => {
  afterAll(async () => prisma.$disconnect());

  it('persists knowledge, status changes and the context manifest of executions', async () => {
    const store = new PrismaFactoryStore(prisma);
    const h = await createHarness({
      store,
      implement: () => writesCorrect,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const k = await h.service.createKnowledge(
      h.projectId,
      {
        kind: 'decision',
        title: 'Pure math',
        body: 'No I/O in math.',
        appliesTo: ['src/**'],
        tags: ['math'],
      },
      'lead',
    );
    const archived = await h.service.updateKnowledge(k.id, { status: 'archived' }, 'lead');
    expect(archived).toMatchObject({
      status: 'archived',
      appliesTo: ['src/**'],
      tags: ['math'],
      source: 'human',
    });
    await h.service.updateKnowledge(k.id, { status: 'active' }, 'lead');
    expect(await store.listKnowledge({ projectId: h.projectId, status: 'active' })).toHaveLength(1);

    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const impl = (await store.listExecutions(task.id)).find((e) => e.mode === 'implement')!;
    expect(impl.contextManifest!.filter((m) => m.source === 'knowledge')).toEqual([
      expect.objectContaining({ id: k.id, title: 'Pure math', source: 'knowledge' }),
    ]);
  });
});

describe.skipIf(!enabled)('atomic approval decisions on PostgreSQL', () => {
  afterAll(async () => prisma.$disconnect());

  it('rolls back the decision when a task transition cannot apply', async () => {
    const store = new PrismaFactoryStore(prisma);
    const h = await createHarness({
      store,
      implement: () => writesCorrect,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const [a] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });
    const audit = (await store.listAudit({ taskId: task.id, limit: 1 }))[0]!;
    await expect(
      store.decideApproval(a!.id, 'approved', 'lead', null, {
        transitions: [
          { taskId: task.id, from: 'REVIEWING', to: 'APPROVED', audit: { ...audit, id: randomUUID() } },
        ],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    expect((await store.getApproval(a!.id))!.status).toBe('pending'); // rolled back
    await h.service.decideApproval(a!.id, 'approve', 'lead', null);
    expect((await store.getTask(task.id))!.state).toBe('APPROVED');
  });
});

describe.skipIf(!enabled)('job leases on PostgreSQL: lost lease', () => {
  afterAll(async () => prisma.$disconnect());

  it('failJob never overwrites a job another worker reclaimed after it was read', async () => {
    let reclaim: (() => Promise<void>) | null = null;
    // Simulate a reclaim landing between failJob's read and its update.
    const racing = prisma.$extends({
      query: {
        job: {
          async findUnique({ args, query }) {
            const row = await query(args);
            if (reclaim) {
              const r = reclaim;
              reclaim = null;
              await r();
            }
            return row;
          },
        },
      },
    }) as unknown as PrismaClient;
    const store = new PrismaFactoryStore(racing);
    const h = await createHarness({
      store,
      implement: () => writesCorrect,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const enqueued = await h.service.enqueueRun(task.id, 'test');
    const mine = await store.claimJob('old-worker', 60_000);
    expect(mine!.id).toBe(enqueued.id);
    reclaim = async () => {
      await prisma.job.update({
        where: { id: enqueued.id },
        data: { leaseOwner: 'new-worker', leaseExpiresAt: new Date(Date.now() + 60_000) },
      });
    };
    await store.failJob(enqueued.id, 'old-worker', 'old worker gave up', 1000);
    expect(await store.getJob(enqueued.id)).toMatchObject({ status: 'running', leaseOwner: 'new-worker' });
  });
});

describe.skipIf(!enabled)('M8 specifications on PostgreSQL', () => {
  afterAll(async () => prisma.$disconnect());
  beforeEach(async () => {
    await prisma.job.deleteMany({});
  });

  it('runs a specification through the job queue and approves it into traced tasks', async () => {
    const store = new PrismaFactoryStore(prisma);
    const h = await createHarness({
      store,
      implement: () => writesCorrect,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const spec = await h.service.createSpecification(
      { projectId: h.projectId, title: 'Mock idea', idea: 'Something small' },
      'pm',
    );
    const job = await store.claimJob('pg-w', 60_000);
    expect(job).toMatchObject({ type: 'run_specification', specificationId: spec.id, taskId: null });
    await new JobWorker(store, h.orchestrator, { owner: 'pg-w', specifications: h.specifications }).process(
      job!,
    );
    const ready = await store.getSpecification(spec.id);
    expect(ready?.state).toBe('REVIEW_PENDING');
    expect(Object.keys(ready!.stages).sort()).toEqual(['analysis', 'architecture', 'product']);
    const execs = await store.listSpecificationExecutions(spec.id);
    expect(execs.map((e) => [e.mode, e.taskId, e.specificationId])).toEqual(
      Array(3).fill(['specify', null, spec.id]),
    );
    // A stale run cannot checkpoint into the current one.
    expect(
      await store.saveSpecificationStage(spec.id, 1, 'product', {
        executionId: randomUUID(),
        provider: 'codex',
        output: {},
        completedAt: new Date().toISOString(),
      }),
    ).toBeNull();

    const { tasks } = await h.service.approveSpecification(spec.id, 'lead');
    const t = await store.getTask(tasks[0]!.task.id);
    expect(t).toMatchObject({ specificationId: spec.id, requirementIds: ['FR-1'] });
    expect((await store.getSpecification(spec.id))?.createdTaskIds).toEqual([t!.id]);
    await expect(h.service.approveSpecification(spec.id, 'lead')).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    expect(await store.nextSpecificationKey(h.projectId)).toBe('SPEC-002');
  });

  it('collapses repeated dependencies, and guards specification transitions by run number', async () => {
    const store = new PrismaFactoryStore(prisma);
    const h = await createHarness({
      store,
      implement: () => writesCorrect,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const created = await h.service.createTaskGraph(
      h.projectId,
      {
        tasks: [
          { ref: 'a', title: 'a', objective: 'a', acceptanceCriteria: ['x'], allowedPaths: ['a/**'] },
          {
            ref: 'b',
            title: 'b',
            objective: 'b',
            acceptanceCriteria: ['x'],
            allowedPaths: ['b/**'],
            dependsOn: ['a', 'a'],
          },
        ],
      },
      'lead',
    );
    expect((await store.getTask(created[1]!.task.id))?.dependsOn).toEqual([created[0]!.task.id]);

    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    await h.service.cancelSpecification(spec.id, 'lead');
    await h.service.rerunSpecification(spec.id, 'lead'); // run 2
    const ev = makeEvent(
      'specification.transitioned',
      { projectId: h.projectId, correlationId: 'c' },
      'old-run',
    );
    await expect(
      store.transitionSpecification(spec.id, 'DRAFTING', 'FAILED', ev, {}, { runNumber: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(await store.getSpecification(spec.id)).toMatchObject({ state: 'DRAFTING', runNumber: 2 });
  });

  it('refuses a job or an execution that belongs to neither or both of a task and a specification', async () => {
    const store = new PrismaFactoryStore(prisma);
    await expect(
      store.enqueueJob({ type: 'run_task', idempotencyKey: randomUUID() } as never),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    // The database enforces it too, whatever the application sends.
    await expect(
      prisma.job.create({ data: { id: randomUUID(), type: 'run_task', idempotencyKey: randomUUID() } }),
    ).rejects.toThrow(/Job_owner_check/);
  });

  it('saves factory settings with compare-and-set and an audit event in the same transaction', async () => {
    const store = new PrismaFactoryStore(prisma);
    const key = `test-${randomUUID()}`;
    const ev = (n: number) =>
      makeEvent('settings.updated', { projectId: 'factory', correlationId: randomUUID() }, 'ops', { key, n });
    expect(await store.getSetting(key)).toBeNull();
    const first = await store.saveSetting(key, { codex: { effort: 'high' } }, 0, 'ops', ev(1));
    expect(first).toMatchObject({ key, version: 1, updatedBy: 'ops', value: { codex: { effort: 'high' } } });
    // A second first-save and a save based on an old version are both refused, and leave no audit.
    await expect(store.saveSetting(key, {}, 0, 'other', ev(2))).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { current: 1, expected: 0 },
    });
    expect((await store.saveSetting(key, { codex: {} }, 1, 'ops', ev(3))).version).toBe(2);
    await expect(store.saveSetting(key, {}, 1, 'other', ev(4))).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    expect(await store.getSetting(key)).toMatchObject({ version: 2, value: { codex: {} } });
    const audit = (await store.listAudit({ projectId: 'factory', limit: 1000 })).filter(
      (e) => e.payload.key === key,
    );
    expect(audit.map((e) => e.payload.n)).toEqual([1, 3]);
    await prisma.factorySetting.delete({ where: { key } });
  });
});

describe.skipIf(!enabled)('approving what was read, on PostgreSQL', () => {
  afterAll(async () => prisma.$disconnect());

  it('a plan attached at the same time is never approved by it', async () => {
    const store = new PrismaFactoryStore(prisma);
    const h = await createHarness({ store, implement: () => ({}), review: () => ({}) });
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    const plan = { steps: 'a', rollback: 'b', verification: 'c' };
    for (let i = 0; i < 10; i++) {
      const read = (await h.service.attachOperationalPlan(t.id, 'ops', plan)).operationalPlan!.id;
      await Promise.allSettled([
        h.service.approveOperationalPlan(t.id, 'lead', read),
        h.service.attachOperationalPlan(t.id, 'ops', { ...plan, steps: `other ${i}` }),
      ]);
      const now = (await store.getTask(t.id))!.operationalPlan!;
      if (now.id !== read) expect(now).toMatchObject({ steps: `other ${i}`, approvedAt: null });
    }
    // Straight at the store, with a plan that is gone.
    await expect(
      store.updateTask(t.id, { operationalPlan: null }, { operationalPlan: randomUUID() }),
    ).rejects.toThrow(/read it again/);
    expect((await store.getTask(t.id))!.operationalPlan).not.toBeNull();
  });
});

describe.skipIf(!enabled)('releases and deployments on PostgreSQL', () => {
  afterAll(async () => prisma.$disconnect());

  it('a record and its job are written together, and an environment is taken once', async () => {
    const store = new PrismaFactoryStore(prisma);
    const h = await createHarness({ store, implement: () => ({}), review: () => ({}) });
    const now = new Date().toISOString();
    const event = (type: 'release.created' | 'deployment.approved') =>
      makeEvent(type, { projectId: h.projectId, correlationId: randomUUID() }, 'me', {});
    const job = (type: SubjectJob['type'], subjectId: string, key = `test:${randomUUID()}`) => ({
      type,
      subjectId,
      idempotencyKey: key,
    });
    const release: Release = {
      id: randomUUID(),
      projectId: h.projectId,
      version: '0.1.0',
      previousVersion: null,
      sha: 'a'.repeat(40),
      state: 'PREPARING',
      reason: null,
      fromSha: null,
      changelog: '',
      artifacts: [],
      evidence: null,
      readiness: [],
      rollback: '',
      createdBy: 'me',
      decidedBy: null,
      decidedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const prepare = job('prepare_release', release.id);
    await store.createRelease(release, event('release.created'), prepare);
    const jobs = (subjectId: string) => prisma.job.count({ where: { subjectId } });
    expect(await jobs(release.id)).toBe(1);

    const make = async () => {
      const d = {
        id: randomUUID(),
        projectId: h.projectId,
        releaseId: release.id,
        environment: 'staging',
        config: {
          name: 'staging',
          kind: 'compose',
          composeFile: 'compose.yml',
          healthUrl: 'http://127.0.0.1:1/',
          healthTimeoutMs: 1_000,
          dockerContext: '',
          envFile: '',
        },
        state: 'APPROVAL_PENDING',
        readiness: [],
        previousReleaseId: null,
        log: '',
        reason: null,
        requestedBy: 'me',
        decidedBy: null,
        decidedAt: null,
        finishedAt: null,
        createdAt: now,
        updatedAt: now,
      } satisfies Deployment;
      return store.createDeployment(d, event('deployment.approved'));
    };
    const start = (d: Deployment, j: SubjectJob) =>
      store.transitionDeployment(
        d.id,
        'APPROVAL_PENDING',
        { state: 'DEPLOYING' },
        event('deployment.approved'),
        j,
      );

    // The job cannot be written (its key is taken): the approval is not recorded either.
    const stuck = await make();
    await expect(start(stuck, job('deploy_release', stuck.id, prepare.idempotencyKey))).rejects.toThrow();
    expect((await store.getDeployment(stuck.id))!.state).toBe('APPROVAL_PENDING');

    // Straight at the database, without the service's own check: one of many wins, with one job.
    const many = [stuck, await make(), await make(), await make()];
    const results = await Promise.allSettled(many.map((d) => start(d, job('deploy_release', d.id))));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await store.listDeployments(h.projectId)).filter((d) => d.state === 'DEPLOYING')).toHaveLength(1);
    expect(await prisma.job.count({ where: { subjectId: { in: many.map((d) => d.id) } } })).toBe(1);
    await prisma.job.deleteMany({ where: { subjectId: { in: [release.id, ...many.map((d) => d.id)] } } });
  });
});

describe.skipIf(!enabled)('benchmark runs on PostgreSQL', () => {
  beforeEach(async () => {
    await prisma.job.deleteMany({});
    await prisma.evaluationRun.deleteMany({});
    await prisma.factorySetting.deleteMany({ where: { key: 'evaluation.limits' } });
  });

  it('stores runs and results, resumes through the job, and claims real work first', async () => {
    const store = new PrismaFactoryStore(prisma);
    const e = createEvaluation({ store });
    const run = await e.runner.start(request({ cases: ['fix-double'], repetitions: 2 }), 'owner');
    await e.drain(1);
    expect((await e.runner.get(run.id)).progress).toEqual({ scored: 1, notScored: 0, pending: 1 });
    await store.enqueueJob({ type: 'run_task', subjectId: randomUUID(), idempotencyKey: randomUUID() });
    const claimed = await store.claimJob('w', 60_000);
    expect(claimed!.type).toBe('run_task');
    await store.completeJob(claimed!.id, 'w', 'succeeded');
    await e.drain();
    const report = await e.runner.report(run.id);
    expect(report.run.status).toBe('completed');
    expect(report.variants[0]!.passRate).toMatchObject({ passed: 2, of: 2 });
    expect((await e.runner.get(run.id)).used.executions).toBe(4);
    // Estimates read the factory's executions table, with the column names it has.
    expect(await store.pastUsage('codex', 'implement', 1)).toBeInstanceOf(Array);
  });
});
