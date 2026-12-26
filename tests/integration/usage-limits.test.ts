// Found while building the reference application (#160): a provider's usage limit ended the task as FAILED.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import { JobWorker, nextWait, type FactoryStore } from '@factory/orchestration';
import { minimalEnv, runProcess } from '@factory/provider-sdk';
import { mockSpecification, type MockStep } from '@factory/mock-provider';
import type { AgentExecutionRequest, AgentExecutionResult } from '@factory/contracts';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

const HOUR = 3_600_000;
const limited = (retryAt?: string): MockStep => ({
  status: 'failed',
  error: {
    code: 'PROVIDER_RATE_LIMITED',
    message: "You've hit your usage limit.",
    retryable: true,
    ...(retryAt ? { retryAt } : {}),
  },
});
const writesCorrect: MockStep = {
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
};
const review = (req: AgentExecutionRequest) => ({ structuredOutput: approve(req.acceptanceCriteria) });
const inHours = (n: number) => new Date(Date.now() + n * HOUR).toISOString();

async function processNext(h: Harness) {
  const job = await h.store.claimJob('w1', 60_000);
  if (!job) return null;
  await new JobWorker(h.store, h.orchestrator, {
    owner: 'w1',
    retryBaseMs: 0,
    specifications: h.specifications,
  }).process(job);
  return h.store.getJob(job.id);
}
const modes = (h: Harness, mode: string) =>
  [...h.implementer.requests, ...h.reviewer.requests].filter((r) => r.mode === mode).length;
/** Only the clock moves: timers and I/O stay real. */
const travel = (ms: number) => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms });
afterEach(() => vi.useRealTimers());

const result = (step: MockStep) => ({ status: step.status, error: step.error }) as AgentExecutionResult;

describe('how long to wait', () => {
  const now = Date.now();
  it('until a little after the reset the provider names', () => {
    const w = nextWait('codex', result(limited(new Date(now + HOUR).toISOString())), null, now)!;
    expect(Date.parse(w.until) - now).toBe(HOUR + 30_000);
  });
  it('without a reset time: longer each time, at most an hour, and not forever', () => {
    const minutes: number[] = [];
    let w = nextWait('codex', result(limited()), null, now);
    while (w) {
      minutes.push((Date.parse(w.until) - now) / 60_000);
      w = nextWait('codex', result(limited()), w, now);
    }
    expect(minutes).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60, 60, 60, 60, 60, 60]);
  });
  it('a reset time that is already over counts as unknown', () => {
    const w = nextWait('codex', result(limited(new Date(now - HOUR).toISOString())), null, now)!;
    expect(w.blind).toBe(1);
  });
  it('only for a usage limit', () => {
    expect(nextWait('codex', result({ status: 'failed' }), null, now)).toBeNull();
  });
});

// Real job rows, but not in the table the other test files claim from (and empty) at the same time.
const ownSchema = () => {
  if (!process.env.DATABASE_URL) return null;
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('schema', `${url.searchParams.get('schema') ?? 'public'}_usage_limits`);
  return url.toString();
};
const database = ownSchema();
const prisma = database ? new PrismaClient({ datasourceUrl: database }) : null;
beforeAll(async () => {
  if (!database) return;
  const r = await runProcess(['npx', 'prisma', 'migrate', 'deploy'], {
    env: { ...minimalEnv([]), DATABASE_URL: database },
    timeoutMs: 120_000,
  });
  if (r.exitCode !== 0) throw new Error(r.stderr || r.stdout);
}, 130_000);
afterAll(() => prisma?.$disconnect());

const stores: Array<[string, () => FactoryStore | undefined]> = [
  ['in memory', () => undefined],
  ...(prisma
    ? ([['on PostgreSQL', () => new PrismaFactoryStore(prisma)]] as Array<[string, () => FactoryStore]>)
    : []),
];

describe.each(stores)('a usage limit pauses the work (%s)', (_name, store) => {
  const harness = async (opts: Parameters<typeof createHarness>[0]) => {
    const s = store();
    if (s) await prisma!.job.deleteMany({}); // jobs are claimed from one table
    return createHarness({ ...opts, ...(s ? { store: s } : {}) });
  };

  it('a task continues in the same run, from its last checkpoint, after the reset', async () => {
    let reviews = 0;
    const until = inHours(2);
    const h = await harness({
      implement: () => writesCorrect,
      review: (req) => (reviews++ === 0 ? limited(until) : review(req)),
    });
    const { id } = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.enqueueRun(id, 'test');

    expect(await processNext(h)).toMatchObject({ status: 'queued', attempts: 0 });
    const task = await h.service.getTask(id);
    expect(task).toMatchObject({ state: 'REVIEWING', runNumber: 1, waiting: { provider: 'claude-code' } });
    expect(Date.parse(task.waiting!.until)).toBeGreaterThan(Date.parse(until));
    expect(await h.store.claimJob('w1', 60_000)).toBeNull(); // nobody asks the provider before the reset
    const { audit } = await h.service.taskDetail(id);
    expect(audit.find((e) => e.type === 'job.deferred')?.payload).toMatchObject({
      until: task.waiting!.until,
      reason: expect.stringContaining('claude-code'),
    });

    await h.store.hurryJobs({ taskId: id }); // the clock of the database does not move
    travel(2 * HOUR + 60_000);
    expect((await processNext(h))?.status).toBe('succeeded');
    expect(await h.service.getTask(id)).toMatchObject({
      state: 'APPROVAL_PENDING',
      runNumber: 1,
      waiting: null,
    });
    expect(modes(h, 'implement')).toBe(1);
  });

  it('a specification does the same', async () => {
    let analyses = 0;
    const h = await harness({
      implement: () => writesCorrect,
      review,
      specify: (req) =>
        req.role === 'business-analyst' && analyses++ === 0
          ? limited(inHours(2))
          : { structuredOutput: mockSpecification(req) },
    });
    const { id } = await h.service.createSpecification(
      { projectId: h.projectId, title: 'x', idea: 'y' },
      'pm',
    );
    expect(await processNext(h)).toMatchObject({ status: 'queued', attempts: 0 });
    const spec = await h.service.getSpecification(id);
    expect(spec).toMatchObject({ state: 'DRAFTING', runNumber: 1, waiting: { blind: 0 } });
    expect(await h.store.claimJob('w1', 60_000)).toBeNull();

    // A person knows that the limit ended early.
    expect((await h.service.continueSpecification(id, 'pm')).waiting).toBeNull();
    expect((await processNext(h))?.status).toBe('succeeded');
    expect(await h.service.getSpecification(id)).toMatchObject({
      state: 'REVIEW_PENDING',
      runNumber: 1,
      waiting: null,
    });
    const written = [...h.implementer.requests, ...h.reviewer.requests];
    expect(written.filter((r) => r.role === 'product-manager')).toHaveLength(1);
    await expect(h.service.continueSpecification(id, 'pm')).rejects.toThrow(/not waiting/);
  });

  it('a person can try a task again before the time the provider gave', async () => {
    let tries = 0;
    const h = await harness({
      implement: () => (tries++ === 0 ? limited(inHours(24)) : writesCorrect),
      review,
    });
    const { id } = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.enqueueRun(id, 'test');
    await processNext(h);
    await h.service.enqueueRun(id, 'lead');
    expect((await processNext(h))?.status).toBe('succeeded');
    expect(await h.service.getTask(id)).toMatchObject({ state: 'APPROVAL_PENDING', runNumber: 1 });
  });
});

describe('while a task waits for a usage limit', () => {
  it('a cancel ends the wait and nothing runs later', async () => {
    const h = await createHarness({ implement: () => limited(inHours(1)), review });
    const { id } = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.enqueueRun(id, 'test');
    await processNext(h);
    await h.service.cancelTask(id, 'lead');
    expect(await h.service.getTask(id)).toMatchObject({ state: 'CANCELLED', waiting: null });
    travel(2 * HOUR);
    await processNext(h);
    expect(modes(h, 'implement')).toBe(1);
  });

  it('a provider that never says when fails the task in the end', async () => {
    const h = await createHarness({ implement: () => limited(), review });
    const { id } = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.enqueueRun(id, 'test');
    for (let i = 0; i < 15; i++) {
      await processNext(h);
      travel(HOUR + 60_000);
    }
    expect(modes(h, 'implement')).toBe(15);
    expect(await h.service.getTask(id)).toMatchObject({ state: 'FAILED', waiting: null });
  });

  it('the work never moves to the other provider, and the limited one is not shut out', async () => {
    const h = await createHarness({ implement: () => limited(), review });
    for (let i = 0; i < 6; i++) {
      const { id } = await h.service.createTask(
        multiplyTask(h.projectId, { title: `t${i} ${randomUUID()}`, allowedPaths: [`src/${i}/**`] }),
        'test',
      );
      await h.service.enqueueRun(id, 'test');
      await processNext(h);
      expect((await h.service.getTask(id)).waiting?.provider).toBe('codex');
    }
    expect(h.reviewer.requests).toHaveLength(0);
  });

  it('a request that runs a task at once gets the waiting task back, and a job continues it', async () => {
    const h = await createHarness({ implement: () => limited(inHours(1)), review });
    const { id } = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(id)).waiting).toMatchObject({ provider: 'codex' });
    expect(await processNext(h)).toMatchObject({ status: 'queued', attempts: 0 });
    expect(await h.store.claimJob('w1', 60_000)).toBeNull();

    // Codex review of PR #169: running it again at once tries the provider, whatever time it gave.
    expect(modes(h, 'implement')).toBe(1);
    expect((await h.service.runNow(id)).waiting).toMatchObject({ provider: 'codex' });
    expect(modes(h, 'implement')).toBe(2);
  });

  it('running it at once and meeting an earlier limit moves the job forward too', async () => {
    let n = 0;
    const h = await createHarness({ implement: () => limited(inHours(n++ ? 1 : 24)), review });
    const { id } = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(id); // waits a day
    await processNext(h); // the job is put back for tomorrow
    await h.service.runNow(id); // now only an hour
    await processNext(h);
    travel(2 * 3_600_000);
    expect(await processNext(h)).toBeTruthy();
    expect(modes(h, 'implement')).toBe(3);
  });

  it('the plan of the first provider is kept while the second one waits', async () => {
    let second = 0;
    const h = await createHarness({
      implement: () => writesCorrect,
      review,
      plan: (_req, _i, provider) =>
        provider === 'claude-code' && second++ === 0
          ? limited(inHours(1))
          : {
              structuredOutput: {
                summary: 'p',
                steps: [{ description: 's', files: ['src/math.js'] }],
                filesToChange: ['src/math.js'],
                testStrategy: 't',
                risks: [],
                openQuestions: [],
              },
            },
    });
    const { id } = await h.service.createTask(multiplyTask(h.projectId, { planning: 'dual' }), 'test');
    await h.service.enqueueRun(id, 'test');
    await processNext(h);
    travel(2 * HOUR);
    await processNext(h);
    expect((await h.service.getTask(id)).state).toBe('APPROVAL_PENDING');
    expect(h.implementer.requests.filter((r) => r.mode === 'plan')).toHaveLength(1);
    expect(h.reviewer.requests.filter((r) => r.mode === 'plan')).toHaveLength(2);
  });

  it('the check of an edited specification waits too, and an edit ends that wait', async () => {
    let analyses = 0;
    const h = await createHarness({
      implement: () => writesCorrect,
      review,
      specify: (req) =>
        req.role === 'business-analyst' && analyses++ === 1
          ? limited(inHours(2))
          : { structuredOutput: mockSpecification(req) },
    });
    const { id } = await h.service.createSpecification(
      { projectId: h.projectId, title: 'x', idea: 'y' },
      'pm',
    );
    await processNext(h);
    const { product, design } = await h.service.specificationDetail(id);
    const edit = { product: { ...product!, vision: 'another vision' }, design, answers: [] };
    await h.service.editSpecification(id, 'lead', { revision: 0, ...edit });
    await h.service.checkSpecification(id, 'lead');
    expect(await processNext(h)).toMatchObject({ status: 'queued', attempts: 0 });
    expect(await h.service.getSpecification(id)).toMatchObject({
      state: 'REVIEW_PENDING',
      check: { status: 'queued' },
      waiting: { provider: expect.any(String) },
    });
    await h.service.continueSpecification(id, 'lead');
    expect((await processNext(h))?.status).toBe('succeeded');
    expect(await h.service.getSpecification(id)).toMatchObject({ check: { status: 'done' }, waiting: null });
  });
});
