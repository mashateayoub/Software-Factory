import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { CauseSuggestionsSchema } from '@factory/contracts';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import type { MockScript } from '@factory/mock-provider';
import {
  Analyst,
  DEFAULT_ORCHESTRATOR_CONFIG,
  InMemoryFactoryStore,
  Insights,
  ProviderRegistry,
  type FactoryStore,
  makeEvent,
} from '@factory/orchestration';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  changesRequired,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

const prisma = process.env.DATABASE_URL ? new PrismaClient() : null;
afterAll(async () => prisma?.$disconnect());

const writes: MockScript = () => ({
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
  usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.25 },
});

const insightsFor = (h: Harness) =>
  new Insights({
    store: h.store,
    bus: h.bus,
    analyst: new Analyst({
      store: h.store,
      providers: new ProviderRegistry([h.implementer, h.reviewer]),
      bus: h.bus,
      artifactRoot: h.artifactRoot,
      config: {
        ...DEFAULT_ORCHESTRATOR_CONFIG,
        providerPreference: ['codex', 'claude-code'],
        executionTimeoutMs: 10_000,
      },
    }),
  });

/** One task that needs a repair: the first review finds a defect, the second approves. */
async function repairedTask(store: FactoryStore) {
  let reviews = 0;
  const h = await createHarness({
    store,
    implement: writes,
    review: (req) => ({
      structuredOutput: reviews++ === 0 ? changesRequired() : approve(req.acceptanceCriteria),
    }),
  });
  const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
  await h.service.runNow(task.id);
  const [approval] = (await h.service.taskDetail(task.id)).approvals;
  await h.service.decideApproval(approval!.id, 'approve', 'alice', null);
  await h.service.mergeNow(task.id, 'alice');
  return { h, task };
}

/** The facts without what differs between two runs of the same script: ids and times. */
async function shape(store: FactoryStore, projectId: string) {
  const f = await store.outcomeFacts({ projectId });
  const taskIds = f.tasks.map((t) => t.id);
  const task = (id: string | null) => (id === null ? null : taskIds.indexOf(id));
  return {
    tasks: f.tasks.map(({ id: _i, projectId: _p, createdAt: _c, ...t }) => t),
    executions: f.executions.map(({ id: _i, taskId, startedAt: _s, ...e }) => ({ ...e, task: task(taskId) })),
    reviews: f.reviews.map(({ taskId, executionId: _e, at: _a, ...r }) => ({ ...r, task: task(taskId) })),
    events: f.events.map(({ taskId, at: _a, ...e }) => ({ ...e, task: task(taskId) })),
  };
}

describe.skipIf(!prisma)('outcome facts', () => {
  it('are the same from PostgreSQL as from memory', async () => {
    const memory = await repairedTask(new InMemoryFactoryStore());
    const postgres = await repairedTask(new PrismaFactoryStore(prisma!));
    const expected = await shape(memory.h.store, memory.h.projectId);
    expect(expected.executions.map((e) => e.mode)).toEqual([
      'implement',
      'review',
      'verify',
      'implement',
      'review',
    ]);
    expect(await shape(postgres.h.store, postgres.h.projectId)).toEqual(expected);
  });
});

/** #15: a year of a busy factory must still be answered at once. */
describe.skipIf(!prisma)('outcome metrics over 100,000 audit events', () => {
  it('are computed in under 2 seconds', async () => {
    const { h } = await repairedTask(new PrismaFactoryStore(prisma!));
    const events = Array.from({ length: 100_000 }, (_, i) => ({
      id: randomUUID(),
      // Most of a real trail is agent output; every twentieth event is one the metrics read.
      type: i % 20 ? 'agent.event' : 'task.transitioned',
      at: new Date(Date.UTC(2026, 0, 1) + i * 1_000),
      projectId: h.projectId,
      taskId: randomUUID(),
      correlationId: 'load',
      actor: 'factory',
      payloadVersion: 1,
      payload: { to: 'RUNNING', reason: 'load', text: 'x'.repeat(200) },
    }));
    // Audit events cannot be deleted, so the load is written in a transaction that is rolled back.
    const rollback = new Error('rollback');
    const measure = prisma!.$transaction(
      async (tx) => {
        for (let i = 0; i < events.length; i += 5_000)
          await tx.auditEvent.createMany({ data: events.slice(i, i + 5_000) });
        const insights = insightsFor({ ...h, store: new PrismaFactoryStore(tx as PrismaClient) });
        const started = performance.now();
        const report = await insights.outcomes({ project: h.projectId, bucket: 'week' });
        expect(performance.now() - started).toBeLessThan(2_000);
        expect(report.metrics.find((m) => m.id === 'completion_rate')).toMatchObject({ n: 1 });
        throw rollback;
      },
      { timeout: 120_000 },
    );
    await expect(measure).rejects.toBe(rollback);
  }, 120_000);
});

const stores: Array<[string, () => FactoryStore]> = [
  ['memory', () => new InMemoryFactoryStore()],
  ...(prisma ? [['PostgreSQL', () => new PrismaFactoryStore(prisma)] as [string, () => FactoryStore]] : []),
];

describe.each(stores)('insights on %s', (_name, store) => {
  it('counts the cached input Claude reports apart, and never counts it twice for Codex', async () => {
    const usage = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 1_000 };
    const h = await createHarness({
      store: store(),
      implement: (req, i) => ({ ...writes(req, i), usage }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria), usage }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const { executions } = await h.store.outcomeFacts({ projectId: h.projectId });
    expect(executions.map((e) => [e.provider, e.tokens])).toEqual([
      ['codex', 15], // its input already contains the cached part
      ['claude-code', 1_015],
    ]);
  });

  it('gives an analysis no more money than the project has left', async () => {
    const caps: Array<number | undefined> = [];
    const h = await createHarness({
      store: store(),
      budget: { usd: 0.05 },
      implement: (req) => {
        caps.push(req.maxBudgetUsd);
        return { structuredOutput: { suggestions: [] } };
      },
      review: () => ({}),
    });
    const analyst = new Analyst({
      store: h.store,
      providers: new ProviderRegistry([h.implementer]),
      bus: h.bus,
      artifactRoot: h.artifactRoot,
      config: { ...DEFAULT_ORCHESTRATOR_CONFIG, providerPreference: ['codex'] },
    });
    await analyst.ask({
      project: (await h.store.getProject(h.projectId))!,
      template: 'analyze.causes',
      question: 'why',
      criteria: ['answered'],
      context: [],
      schema: CauseSuggestionsSchema,
      actor: 'alice',
    });
    expect(caps).toEqual([0.05]);
  });

  it('measures a repaired task and drills down to it', async () => {
    const { h, task } = await repairedTask(store());
    const insights = insightsFor(h);
    const report = await insights.outcomes({ project: h.projectId, by: 'project', bucket: 'day' });
    const metric = (id: string) => report.metrics.find((m) => m.id === id)!;
    expect(metric('first_pass_rate')).toMatchObject({ value: 0, n: 1 });
    expect(metric('repair_cycles')).toMatchObject({ value: 1, n: 1 });
    expect(report.slices).toEqual([expect.objectContaining({ key: h.projectId, label: 'Tiny Repo' })]);
    const behind = await insights.outcomeTasks('repair_cycles', { project: h.projectId });
    expect(behind.items).toEqual([expect.objectContaining({ taskId: task.id, value: 1 })]);
    await expect(insights.outcomeTasks('nonsense', {})).rejects.toThrow();
  });

  it('keeps what the rule said when a person corrects a cause', async () => {
    const { h, task } = await repairedTask(store());
    const insights = insightsFor(h);
    const [item] = (await insights.causes(task.id)).items;
    expect(item).toMatchObject({ kind: 'finding', cause: 'wrong-implementation', source: 'rule' });
    await insights.correctCause(task.id, { itemId: item!.id, cause: 'weak-test', note: 'no test' }, 'alice');
    const after = await insights.correctCause(task.id, { itemId: item!.id, cause: 'requirement-gap' }, 'bob');
    expect(after.items[0]).toMatchObject({
      cause: 'requirement-gap',
      source: 'human',
      original: 'wrong-implementation',
    });
    expect(after.history.map((l) => [l.author, l.previous, l.cause, l.note])).toEqual([
      ['alice', 'wrong-implementation', 'weak-test', 'no test'],
      ['bob', 'weak-test', 'requirement-gap', null],
    ]);
    await expect(
      insights.correctCause(task.id, { itemId: `gate:${randomUUID()}`, cause: 'weak-test' }, 'alice'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('asks an agent only about items no rule covers, and marks its answer', async () => {
    const asked: string[] = [];
    const h = await createHarness({
      store: store(),
      gates: [
        { gate: 'D', name: 'hangs', argv: ['node', '-e', 'setTimeout(() => {}, 60000)'], timeoutMs: 1_000 },
      ],
      implement: (req, i) => {
        if (req.mode !== 'analyze') return writes(req, i);
        asked.push(req.workspacePath);
        const items = JSON.parse(req.context[0]!.content) as Array<{ itemId: string }>;
        return {
          structuredOutput: {
            suggestions: [
              ...items.map((o) => ({ itemId: o.itemId, cause: 'environment', reason: 'the command hung' })),
              { itemId: 'gate:invented', cause: 'environment', reason: 'not asked for' },
            ],
          },
        };
      },
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const insights = insightsFor(h);
    const before = await insights.causes(task.id);
    const open = before.items.filter((i) => i.cause === 'unclassified');
    expect(open.length).toBeGreaterThan(0);

    const after = await insights.suggestCauses(task.id, 'alice');
    expect(after.items.filter((i) => i.source === 'agent').map((i) => i.id)).toEqual(open.map((i) => i.id));
    expect(after.history.every((l) => l.source === 'agent' && l.author === 'codex')).toBe(true);
    expect(after.history.some((l) => l.itemId === 'gate:invented')).toBe(false);
    // It worked in a folder of its own, never in the task's workspace.
    expect(asked).toEqual([expect.stringContaining('_analysis')]);
    // Nothing left to ask about.
    await insights.suggestCauses(task.id, 'alice');
    expect(asked).toHaveLength(1);

    // A person who says the cause is not known has answered; no agent is paid to guess again.
    await insights.correctCause(
      task.id,
      { itemId: open[0]!.id, cause: 'unclassified', note: 'no idea' },
      'bob',
    );
    await insights.suggestCauses(task.id, 'alice');
    expect(asked).toHaveLength(1);
  }, 60_000);

  it('reports a recurring problem once, keeps it dismissed, and links its tasks', async () => {
    let reviews = 0;
    const h = await createHarness({
      store: store(),
      implement: writes,
      // Every task is sent back once for the same kind of defect.
      review: (req) => ({
        structuredOutput: reviews++ % 2 === 0 ? changesRequired() : approve(req.acceptanceCriteria),
      }),
    });
    const ids: string[] = [];
    for (const key of ['TASK-001', 'TASK-002']) {
      const task = await h.service.createTask({ ...multiplyTask(h.projectId), key }, 'test');
      await h.service.runNow(task.id);
      ids.push(task.id);
      // Closed without merging, so the next task may work on the same file.
      const [approval] = (await h.service.taskDetail(task.id)).approvals;
      await h.service.decideApproval(approval!.id, 'reject', 'alice', 'not wanted');
    }
    const insights = insightsFor(h);
    const first = await insights.analyzePatterns({ project: h.projectId }, 'alice');
    const p = first[0]!;
    expect(p.taskIds).toEqual([...ids].sort());

    await insights.dismissPattern(p.id, { reason: 'known and accepted' }, 'alice');
    const again = await insights.analyzePatterns({ project: h.projectId }, 'scheduler');
    expect(again.find((x) => x.id === p.id)).toMatchObject({
      status: 'dismissed',
      dismissReason: 'known and accepted',
      firstSeenAt: p.firstSeenAt,
    });
    expect(await insights.patterns(h.projectId)).toHaveLength(first.length);

    // Two scans that both find something new: one record, under the id that was stored first.
    const twin = { ...p, id: randomUUID(), signature: `${p.signature}:twin` };
    const event = () =>
      makeEvent('patterns.analyzed', { projectId: h.projectId, correlationId: 'twin' }, 'test', {});
    await Promise.all([
      h.store.savePatterns([twin], event()),
      h.store.savePatterns([{ ...twin, id: randomUUID() }], event()),
    ]);
    const twins = (await h.store.listPatterns({ projectId: h.projectId })).filter(
      (x) => x.signature === twin.signature,
    );
    expect(twins).toHaveLength(1);

    // A dismissal that arrives while a scan is writing is not undone by it.
    const q = again.find((x) => x.status === 'open') ?? p;
    const save = h.store.savePatterns.bind(h.store);
    vi.spyOn(h.store, 'savePatterns').mockImplementationOnce(async (patterns, audit) => {
      await insights.dismissPattern(q.id, { reason: 'while scanning' }, 'bob');
      await save(patterns, audit);
    });
    const during = await insights.analyzePatterns({ project: h.projectId }, 'scheduler');
    expect(during.find((x) => x.id === q.id)).toMatchObject({
      status: 'dismissed',
      dismissReason: 'while scanning',
    });
  }, 60_000);
});
