// M8: idea → specification → independent analysis → decisions and task graph → human approval → tasks.
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mockSpecification } from '@factory/mock-provider';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { WorkspaceManager } from '@factory/workspace-manager';
import {
  DEFAULT_ORCHESTRATOR_CONFIG,
  InMemoryFactoryStore,
  ProviderRegistry,
  SpecificationWorkflow,
  JobWorker,
  independentCritic,
  makeEvent,
  unanchoredScope,
  validateSpecificationPlan,
  type FactoryStore,
} from '@factory/orchestration';
import { FactoryError, type AgentExecutionRequest } from '@factory/contracts';
import { detailed } from '../support/design.js';
import { approve, createHarness, implReport, type Harness } from '../support/harness.js';

const noop = () => ({ structuredOutput: implReport() });
const review = (req: AgentExecutionRequest) => ({ structuredOutput: approve(req.acceptanceCriteria) });

const product = (extra: Record<string, unknown> = {}) => ({
  title: 'Shopping list',
  problem: 'People forget groceries',
  vision: 'A shared list',
  targetUsers: ['households'],
  requirements: [
    {
      id: 'FR-1',
      kind: 'functional',
      statement: 'Users can add an item',
      priority: 'must',
      acceptanceCriteria: ['an added item is listed'],
      rationale: 'core',
    },
    {
      id: 'FR-2',
      kind: 'functional',
      statement: 'Users can remove an item',
      priority: 'must',
      acceptanceCriteria: ['a removed item is gone'],
      rationale: 'core',
    },
    {
      id: 'NFR-1',
      kind: 'non-functional',
      statement: 'Lists load in under a second',
      priority: 'should',
      acceptanceCriteria: ['p95 < 1s'],
      rationale: 'ux',
    },
  ],
  successMetrics: ['weekly active households'],
  assumptions: [],
  outOfScope: [],
  openQuestions: [],
  ...extra,
});

const task = (ref: string, requirementIds: string[], extra: Record<string, unknown> = {}) => ({
  ref,
  title: `Task ${ref}`,
  kind: 'feature',
  role: 'backend-engineer',
  objective: `Implement ${requirementIds.join(', ')}`,
  acceptanceCriteria: ['tests pass'],
  allowedPaths: ['src/**', 'test/**'],
  dependsOn: [],
  requirementIds,
  ...extra,
});

const design = (tasks = [task('store', ['FR-1']), task('remove', ['FR-2'], { dependsOn: ['store'] })]) =>
  detailed({
    summary: 'Small module in src/',
    components: [{ name: 'list', responsibility: 'items', kind: 'module', uses: [] }] as never,
    decisions: [
      {
        id: 'ADR-1',
        title: 'Keep items in memory',
        context: 'tiny scope',
        decision: 'an array in src/list.js',
        consequences: 'no persistence yet',
        alternatives: ['sqlite'],
      },
    ],
    risks: [],
    tasks,
  });

const sound = { verdict: 'sound', summary: 'ok', findings: [], edgeCases: ['empty name'] };

/** Specification script by role; each override receives the call index of that role. */
function specScript(overrides: Partial<Record<string, (i: number, req: AgentExecutionRequest) => unknown>>) {
  const calls = new Map<string, number>();
  return (req: AgentExecutionRequest) => {
    const i = calls.get(req.role) ?? 0;
    calls.set(req.role, i + 1);
    const o = overrides[req.role];
    const out =
      o?.(i, req) ??
      (req.role === 'product-manager'
        ? product()
        : req.role === 'business-analyst'
          ? sound
          : req.role === 'solution-architect'
            ? design()
            : mockSpecification(req));
    return { structuredOutput: out, summary: req.role, usage: { costUsd: 0.01 } };
  };
}

async function runJob(h: Harness) {
  const store = h.store;
  const job = await store.claimJob('w1', 60_000);
  expect(job?.type).toBe('run_specification');
  await new JobWorker(store, h.orchestrator, { owner: 'w1', specifications: h.specifications }).process(job!);
  return store.getJob(job!.id);
}

const requests = (h: Harness) =>
  [...h.implementer.requests, ...h.reviewer.requests].filter((r) => r.mode === 'specify');

describe('M8 specification workflow', () => {
  it('turns an idea into a validated plan, then into traced tasks and active decisions on approval', async () => {
    const h = await createHarness({ implement: noop, review, specify: specScript({}) });
    const spec = await h.service.createSpecification(
      { projectId: h.projectId, title: 'Shopping list', idea: 'A shared grocery list for households' },
      'pm@example',
    );
    expect(spec).toMatchObject({ key: 'SPEC-001', state: 'DRAFTING', runNumber: 1 });
    expect((await runJob(h))?.status).toBe('succeeded');

    const detail = await h.service.specificationDetail(spec.id);
    expect(detail.specification.state).toBe('REVIEW_PENDING');
    expect(Object.keys(detail.specification.stages).sort()).toEqual(['analysis', 'architecture', 'product']);
    expect(detail.issues).toEqual([]);
    expect(detail.product?.requirements).toHaveLength(3);
    // Author (PM, architect) on one provider; the independent critic (BA) on the other.
    const byRole = Object.fromEntries(requests(h).map((r) => [r.role, r]));
    expect(h.implementer.requests.map((r) => r.role)).toEqual(['product-manager', 'solution-architect']);
    expect(h.reviewer.requests.map((r) => r.role)).toEqual(['business-analyst']);
    for (const r of requests(h)) {
      expect(r.policy.sandbox).toBe('read-only');
      expect(r.taskId).toBeUndefined();
      expect(r.specificationId).toBe(spec.id);
      expect(r.workspacePath).not.toBe(h.repo); // a snapshot of main, never the user's working copy
      expect(r.systemInstructions).toContain('read-only specification work');
    }
    expect(byRole['business-analyst']!.context.some((c) => !c.trusted && c.content.includes('FR-1'))).toBe(
      true,
    );
    expect(byRole['solution-architect']!.systemInstructions).toContain('Solution architect');
    expect(existsSync(byRole['product-manager']!.workspacePath)).toBe(false); // snapshot removed afterwards
    expect(detail.executions).toHaveLength(3);
    expect(detail.executions.every((e) => e.taskId === null && e.specificationId === spec.id)).toBe(true);
    // Specification work counts against the project's usage like any other execution.
    expect((await h.service.projectUsage(h.projectId)).usage.costUsd).toBeCloseTo(0.03);
    // Nothing is created before a human approves.
    expect(await h.service.listTasks({ projectId: h.projectId })).toEqual([]);

    const { specification, tasks } = await h.service.approveSpecification(spec.id, 'lead@example', {
      note: 'go',
    });
    expect(specification).toMatchObject({ state: 'APPROVED', decidedBy: 'lead@example', decisionNote: 'go' });
    expect(tasks.map((t) => [t.ref, t.task.state])).toEqual([
      ['store', 'READY'],
      ['remove', 'BLOCKED'],
    ]);
    const [store, remove] = tasks.map((t) => t.task);
    expect(store).toMatchObject({ specificationId: spec.id, requirementIds: ['FR-1'] });
    expect(remove!.dependsOn).toEqual([store!.id]);
    expect(remove!.description).toContain('FR-2: Users can remove an item');
    expect(specification.createdTaskIds).toEqual([store!.id, remove!.id]);
    expect(specification.outcome.taskRefs).toEqual({ store: store!.id, remove: remove!.id });
    const decisions = await h.service.listKnowledge(h.projectId, { kind: 'decision' });
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ status: 'active', title: 'SPEC-001 ADR-1: Keep items in memory' });
    // Approval cannot be repeated.
    await expect(h.service.approveSpecification(spec.id, 'lead@example')).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    expect(await h.service.listTasks({ projectId: h.projectId })).toHaveLength(2);
  });

  it('revises the specification once when the independent analysis finds blocking defects', async () => {
    const blocking = {
      verdict: 'needs_revision',
      summary: 'removal is undefined',
      findings: [
        {
          id: 'A-1',
          kind: 'ambiguity',
          severity: 'blocking',
          requirementIds: ['FR-2'],
          description: 'remove by name or id?',
          suggestion: 'by id',
        },
      ],
      edgeCases: [],
    };
    const h = await createHarness({
      implement: noop,
      review,
      specify: specScript({
        'business-analyst': (i) => (i === 0 ? blocking : sound),
        'product-manager': (i) => product(i === 0 ? {} : { title: 'Shopping list v2' }),
      }),
    });
    const spec = await h.service.createSpecification(
      { projectId: h.projectId, title: 'List', idea: 'A grocery list' },
      'pm',
    );
    await runJob(h);
    const d = await h.service.specificationDetail(spec.id);
    expect(d.specification.state).toBe('REVIEW_PENDING');
    expect(Object.keys(d.specification.stages).sort()).toEqual([
      'analysis',
      'architecture',
      'product',
      're-analysis',
      'revision',
    ]);
    expect(d.product?.title).toBe('Shopping list v2'); // the revision is what gets approved
    const revision = h.implementer.requests.filter((r) => r.role === 'product-manager')[1]!;
    expect(revision.context.some((c) => c.content.includes('remove by name or id?'))).toBe(true);
  });

  it('repairs a plan that fails deterministic validation, and fails it when the repair does not fix it', async () => {
    const bad = design([
      task('a', ['FR-1'], { dependsOn: ['b'] }),
      task('b', ['FR-9'], { dependsOn: ['a'], allowedPaths: ['../outside/**'] }),
    ]);
    const fixed = await createHarness({
      implement: noop,
      review,
      specify: specScript({ 'solution-architect': (i) => (i === 0 ? bad : design()) }),
    });
    const s1 = await fixed.service.createSpecification(
      { projectId: fixed.projectId, title: 'x', idea: 'y' },
      'pm',
    );
    await runJob(fixed);
    expect((await fixed.service.getSpecification(s1.id)).state).toBe('REVIEW_PENDING');
    const repair = fixed.implementer.requests.filter((r) => r.role === 'solution-architect')[1]!;
    const issues = repair.context.find((c) => c.kind === 'review-findings')!;
    expect(issues.trusted).toBe(true);
    for (const code of ['graph', 'unknown-requirement', 'uncovered-requirement', 'unsafe-path'])
      expect(issues.content).toContain(`[${code}]`);

    const stuck = await createHarness({
      implement: noop,
      review,
      specify: specScript({ 'solution-architect': () => bad }),
    });
    const s2 = await stuck.service.createSpecification(
      { projectId: stuck.projectId, title: 'x', idea: 'y' },
      'pm',
    );
    await runJob(stuck);
    const failed = await stuck.service.getSpecification(s2.id);
    expect(failed.state).toBe('FAILED');
    expect((failed.outcome.issues as unknown[]).length).toBeGreaterThan(0);
    await expect(stuck.service.approveSpecification(s2.id, 'lead')).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
  });

  it('fails on output that does not match the schema, and reruns with the approver feedback', async () => {
    const h = await createHarness({
      implement: noop,
      review,
      specify: specScript({ 'product-manager': (i) => (i === 0 ? { title: 'no requirements' } : undefined) }),
    });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    await runJob(h);
    const failed = await h.service.getSpecification(spec.id);
    expect(failed.state).toBe('FAILED');
    expect(failed.outcome.reason).toContain('does not match its schema');

    const rerun = await h.service.rerunSpecification(spec.id, 'lead', { note: 'Focus on households' });
    expect(rerun).toMatchObject({ state: 'DRAFTING', runNumber: 2, stages: {} });
    await runJob(h);
    expect((await h.service.getSpecification(spec.id)).state).toBe('REVIEW_PENDING');
    const pm = h.implementer.requests.filter((r) => r.role === 'product-manager')[1]!;
    expect(pm.taskSpecification).toContain('Focus on households');
  });

  it('resumes after an infrastructure failure without repeating completed stages', async () => {
    class FlakyOnce extends InMemoryFactoryStore {
      fail = true;
      override async createExecution(...a: Parameters<InMemoryFactoryStore['createExecution']>) {
        if (this.fail && a[0].specificationId && this.executions.size === 1) {
          this.fail = false;
          throw new Error('database unavailable');
        }
        return super.createExecution(...a);
      }
    }
    const store: FactoryStore = new FlakyOnce();
    const h = await createHarness({ store, implement: noop, review, specify: specScript({}) });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    const job = await store.claimJob('w1', 60_000);
    const worker = new JobWorker(store, h.orchestrator, {
      owner: 'w1',
      specifications: h.specifications,
      retryBaseMs: 0,
    });
    await worker.process(job!);
    expect(await store.getJob(job!.id)).toMatchObject({ status: 'queued' }); // retried, not dead
    expect((await h.service.getSpecification(spec.id)).stages.product).toBeDefined();
    await worker.process((await store.claimJob('w1', 60_000))!);
    expect((await h.service.getSpecification(spec.id)).state).toBe('REVIEW_PENDING');
    expect(h.implementer.requests.filter((r) => r.role === 'product-manager')).toHaveLength(1);
  });

  it('cancels a running specification: the execution is stopped and no later stage runs', async () => {
    const h = await createHarness({
      implement: noop,
      review,
      specify: (req) => ({
        ...specScript({})(req),
        delayMs: req.role === 'product-manager' ? 2_000 : 0,
      }),
    });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    const running = runJob(h);
    await new Promise((r) => setTimeout(r, 200));
    await h.service.cancelSpecification(spec.id, 'lead');
    expect((await running)?.status).toBe('cancelled');
    const s = await h.service.getSpecification(spec.id);
    expect(s.state).toBe('CANCELLED');
    expect(s.stages).toEqual({});
    expect(h.reviewer.requests).toHaveLength(0);
  });

  it('stops at the project budget like task work does', async () => {
    const h = await createHarness({
      implement: noop,
      review,
      budget: { usd: 0.005 },
      specify: specScript({}),
    });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    await runJob(h);
    const s = await h.service.getSpecification(spec.id);
    expect(s.state).toBe('FAILED');
    expect(s.outcome).toMatchObject({ budget: true });
    expect(h.reviewer.requests).toHaveLength(0); // the analysis never started
  });

  it('rejects unknown providers and lists the agent organization', async () => {
    const h = await createHarness({ implement: noop, review });
    await expect(
      h.service.createSpecification(
        { projectId: h.projectId, title: 'x', idea: 'y', criticProvider: 'mock' },
        'pm',
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const roles = h.service.listRoles();
    expect(roles.map((r) => r.id)).toContain('solution-architect');
    expect(roles.find((r) => r.id === 'business-analyst')).toMatchObject({
      sandbox: 'read-only',
      modes: ['specify'],
    });
  });
});

describe('Codex review 1 of PR #4: regressions', () => {
  it('P2: a finished run never ends a newer run of the same specification', async () => {
    const h = await createHarness({
      implement: noop,
      review,
      specify: (req) => ({
        ...specScript({})(req),
        delayMs: req.role === 'product-manager' ? 800 : 0,
      }),
    });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    const run1 = runJob(h);
    await new Promise((r) => setTimeout(r, 200));
    // Another API process cancels and reruns while run 1's execution is still finishing.
    const s = (await h.store.getSpecification(spec.id))!;
    await h.store.transitionSpecification(
      spec.id,
      'DRAFTING',
      'CANCELLED',
      makeEvent(
        'specification.transitioned',
        { projectId: h.projectId, workflowId: spec.id, correlationId: 'c' },
        'other-api',
        {},
      ),
    );
    await h.service.rerunSpecification(spec.id, 'lead');
    expect(s.runNumber).toBe(1);
    await run1;
    // Run 1 stopped without touching run 2.
    expect(await h.service.getSpecification(spec.id)).toMatchObject({
      state: 'DRAFTING',
      runNumber: 2,
      stages: {},
    });
    await runJob(h);
    expect(await h.service.getSpecification(spec.id)).toMatchObject({
      state: 'REVIEW_PENDING',
      runNumber: 2,
    });
  });

  it('P2: approved decisions are active before any generated task can be scheduled', async () => {
    class Watch extends InMemoryFactoryStore {
      decisionsAtFirstRun: number | null = null;
      override async enqueueJob(...a: Parameters<InMemoryFactoryStore['enqueueJob']>) {
        if (a[0].type === 'run_task' && this.decisionsAtFirstRun === null)
          this.decisionsAtFirstRun = [...this.knowledge.values()].filter(
            (k) => k.kind === 'decision' && k.status === 'active',
          ).length;
        return super.enqueueJob(...a);
      }
    }
    const store = new Watch();
    const h = await createHarness({ store, implement: noop, review, specify: specScript({}) });
    await h.service.updateProject(h.projectId, { scheduling: { autoRun: true } }, 'lead');
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    await runJob(h);
    await h.service.approveSpecification(spec.id, 'lead');
    expect(store.decisionsAtFirstRun).toBe(1);
  });

  it('P2: undoing a failed approval also withdraws its decisions', async () => {
    class FailGraph extends InMemoryFactoryStore {
      override async createTask(...a: Parameters<InMemoryFactoryStore['createTask']>) {
        if (a[0].specificationId) throw new Error('database unavailable');
        return super.createTask(...a);
      }
    }
    const h = await createHarness({
      store: new FailGraph(),
      implement: noop,
      review,
      specify: specScript({}),
    });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    await runJob(h);
    await expect(h.service.approveSpecification(spec.id, 'lead')).rejects.toThrow('database unavailable');
    expect((await h.service.getSpecification(spec.id)).state).toBe('REVIEW_PENDING');
    expect(await h.service.listKnowledge(h.projectId, { status: 'active' })).toEqual([]);
  });

  it('P2: repeated dependencies are rejected in a plan and collapsed for any task', async () => {
    const h = await createHarness({
      implement: noop,
      review,
      specify: specScript({
        'solution-architect': (i) =>
          design([
            task('store', ['FR-1']),
            task('remove', ['FR-2'], { dependsOn: i === 0 ? ['store', 'store'] : ['store'] }),
          ]),
      }),
    });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    await runJob(h);
    const repair = h.implementer.requests.filter((r) => r.role === 'solution-architect')[1]!;
    expect(repair.context.find((c) => c.kind === 'review-findings')!.content).toContain(
      'lists store more than once in dependsOn',
    );
    expect((await h.service.getSpecification(spec.id)).state).toBe('REVIEW_PENDING');
    const [a] = await h.service.createTaskGraph(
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
    const b = (await h.service.listTasks({ projectId: h.projectId })).find((t) => t.title === 'b')!;
    expect(b.dependsOn).toEqual([a!.task.id]);
  });

  it.each(['**/**', '***', '*/**', '**/*', '*', '**/*.ts', '*/*/**'])(
    'P2: rejects the whole-repository scope %s however it is spelled',
    (glob) => expect(unanchoredScope(glob)).toBe(true),
  );

  it.each(['src/**', 'apps/web/**', '**/*.test.ts', 'docs/*.md', 'README.md', 'packages/*/src/**'])(
    'accepts the anchored scope %s',
    (glob) => expect(unanchoredScope(glob)).toBe(false),
  );

  it('P2: a plan with an equivalent whole-repository scope fails validation', () => {
    const issues = validateSpecificationPlan(
      product() as never,
      design([task('a', ['FR-1'], { allowedPaths: ['**/**'] }), task('b', ['FR-2'])]) as never,
    );
    expect(issues).toEqual([
      expect.objectContaining({ code: 'unsafe-path', message: expect.stringContaining('**/**') }),
    ]);
  });

  it('P2: the critic runs on the other provider even when the same one was requested for both', async () => {
    const h = await createHarness({ implement: noop, review, specify: specScript({}) });
    const spec = await h.service.createSpecification(
      { projectId: h.projectId, title: 'x', idea: 'y', authorProvider: 'codex', criticProvider: 'codex' },
      'pm',
    );
    await runJob(h);
    expect(h.reviewer.requests.map((r) => r.role)).toEqual(['business-analyst']); // claude-code
    expect((await h.service.getSpecification(spec.id)).outcome.routing).toEqual(
      expect.arrayContaining(['critic must be independent of the author: claude-code instead of codex']),
    );
  });

  it('keeps a same-provider critic only without a second healthy provider, and never upgrades mock', () => {
    const up = (provider: 'codex' | 'claude-code' | 'mock') => ({ provider, status: 'healthy' }) as never;
    const down = (provider: 'codex' | 'claude-code') => ({ provider, status: 'unavailable' }) as never;
    const pref = ['codex', 'claude-code'] as const;
    expect(independentCritic('codex', 'codex', [up('codex'), up('claude-code')], pref).provider).toBe(
      'claude-code',
    );
    expect(independentCritic('codex', 'codex', [up('codex'), down('claude-code')], pref)).toMatchObject({
      provider: 'codex',
      reason: expect.stringContaining('no second healthy provider'),
    });
    expect(
      independentCritic('mock', 'mock', [up('mock'), up('codex'), up('claude-code')], pref).provider,
    ).toBe('mock');
    expect(independentCritic('codex', 'claude-code', [up('codex'), up('claude-code')], pref)).toEqual({
      provider: 'claude-code',
      reason: null,
    });
  });
});

describe('Codex review 3 of PR #4: regressions', () => {
  it('P2: a failure while activating decisions undoes the approval and withdraws the decisions already made', async () => {
    class FailSecondDecision extends InMemoryFactoryStore {
      calls = 0;
      override async createKnowledge(...a: Parameters<InMemoryFactoryStore['createKnowledge']>) {
        if (a[0].kind === 'decision' && ++this.calls === 2) throw new Error('database unavailable');
        return super.createKnowledge(...a);
      }
    }
    const twoDecisions = () => {
      const d = design();
      return { ...d, decisions: [d.decisions[0]!, { ...d.decisions[0]!, id: 'ADR-2', title: 'Second' }] };
    };
    const h = await createHarness({
      store: new FailSecondDecision(),
      implement: noop,
      review,
      specify: specScript({ 'solution-architect': () => twoDecisions() }),
    });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    await runJob(h);
    await expect(h.service.approveSpecification(spec.id, 'lead')).rejects.toThrow('database unavailable');
    expect((await h.service.getSpecification(spec.id)).state).toBe('REVIEW_PENDING');
    expect(await h.service.listKnowledge(h.projectId, { status: 'active' })).toEqual([]);
    expect(await h.service.listTasks({ projectId: h.projectId })).toEqual([]);
    // The approval can be retried and then succeeds.
    const { tasks } = await h.service.approveSpecification(spec.id, 'lead');
    expect(tasks).toHaveLength(2);
  });

  it('P2: two jobs for the same specification never run it concurrently', async () => {
    const h = await createHarness({
      implement: noop,
      review,
      specify: (req) => ({ ...specScript({})(req), delayMs: 100 }),
    });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    const [a, b] = await Promise.allSettled([h.specifications.run(spec.id), h.specifications.run(spec.id)]);
    const rejected = [a, b].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toMatchObject({ code: 'WORKSPACE_LOCKED', details: { deferred: true } });
    expect(h.implementer.requests.filter((r) => r.role === 'product-manager')).toHaveLength(1);
    expect((await h.service.getSpecification(spec.id)).state).toBe('REVIEW_PENDING');
  });
});

describe('Codex review 4 of PR #4: regressions', () => {
  it('P2: a run superseded just before its final transition ends quietly and never fails the newer run', async () => {
    class Hook extends InMemoryFactoryStore {
      onValidated: (() => Promise<void>) | null = null;
      override async appendAudit(e: Parameters<InMemoryFactoryStore['appendAudit']>[0]) {
        await super.appendAudit(e);
        if (e.type === 'specification.validated' && e.payload.passed && this.onValidated) {
          const hook = this.onValidated;
          this.onValidated = null;
          await hook(); // cancel and rerun from another API process, while this audit is being persisted
        }
      }
    }
    const store = new Hook();
    const h = await createHarness({ store, implement: noop, review, specify: specScript({}) });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    store.onValidated = async () => {
      await store.transitionSpecification(
        spec.id,
        'DRAFTING',
        'CANCELLED',
        makeEvent('specification.transitioned', { projectId: h.projectId, correlationId: 'c' }, 'other-api'),
      );
      await h.service.rerunSpecification(spec.id, 'lead');
    };
    const first = await runJob(h);
    expect(first?.status).toBe('succeeded'); // ended quietly: not retried, not dead-lettered
    expect(await h.service.getSpecification(spec.id)).toMatchObject({ state: 'DRAFTING', runNumber: 2 });
    await runJob(h);
    expect(await h.service.getSpecification(spec.id)).toMatchObject({
      state: 'REVIEW_PENDING',
      runNumber: 2,
    });
  });

  it('P2: dead-lettering a job never fails a newer run of its specification', async () => {
    const h = await createHarness({ implement: noop, review, specify: specScript({}) });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    const store = h.store as InMemoryFactoryStore;
    const job = (await store.claimJob('w1', 60_000))!;
    await h.service.cancelSpecification(spec.id, 'lead');
    await h.service.rerunSpecification(spec.id, 'lead'); // run 2, with its own job
    // Run 1's job fails permanently (e.g. a deterministic refusal) and is dead-lettered.
    const failing = {
      run: async () => Promise.reject(new FactoryError('VALIDATION_FAILED', 'boom')),
      isActive: () => false,
    };
    await new JobWorker(store, h.orchestrator, { owner: 'w1', specifications: failing as never }).process(
      job,
    );
    expect(await store.getJob(job.id)).toMatchObject({ status: 'dead' });
    expect(await h.service.getSpecification(spec.id)).toMatchObject({ state: 'DRAFTING', runNumber: 2 });
  });

  it('a job runs only the run it was enqueued for, never a newer one', async () => {
    const h = await createHarness({ implement: noop, review, specify: specScript({}) });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    const store = h.store as InMemoryFactoryStore;
    const run1Job = (await store.claimJob('w1', 60_000))!;
    await h.service.cancelSpecification(spec.id, 'lead');
    await h.service.rerunSpecification(spec.id, 'lead');
    await new JobWorker(store, h.orchestrator, { owner: 'w1', specifications: h.specifications }).process(
      run1Job,
    );
    expect(h.implementer.requests).toHaveLength(0); // run 1's job did not execute run 2
    expect(await h.service.getSpecification(spec.id)).toMatchObject({ state: 'DRAFTING', runNumber: 2 });
    await runJob(h);
    expect(await h.service.getSpecification(spec.id)).toMatchObject({
      state: 'REVIEW_PENDING',
      runNumber: 2,
    });
  });
});

describe('Codex review 5 of PR #4: regressions', () => {
  it('P2: a second worker process cannot take over a live run’s snapshot', async () => {
    const h = await createHarness({
      implement: noop,
      review,
      specify: (req) => ({ ...specScript({})(req), delayMs: req.role === 'product-manager' ? 400 : 0 }),
    });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    // A second process: its own workflow (own in-memory ownership), same database and same disk.
    const other = new SpecificationWorkflow({
      store: h.store,
      providers: new ProviderRegistry([h.implementer, h.reviewer]),
      workspaces: new WorkspaceManager(h.workspaceRoot),
      bus: h.bus,
      artifactRoot: h.artifactRoot,
      config: {
        ...DEFAULT_ORCHESTRATOR_CONFIG,
        providerPreference: ['codex', 'claude-code'],
        executionTimeoutMs: 10_000,
      },
    });
    const first = h.specifications.run(spec.id);
    await new Promise((r) => setTimeout(r, 150));
    await expect(other.run(spec.id)).rejects.toMatchObject({
      code: 'WORKSPACE_LOCKED',
      details: { deferred: true },
    });
    expect((await first).state).toBe('REVIEW_PENDING');
    expect(h.implementer.requests.filter((r) => r.role === 'product-manager')).toHaveLength(1);
    expect(readdirSync(join(h.workspaceRoot, readdirSync(h.workspaceRoot)[0]!, 'locks'))).toEqual([]); // released
  });

  it('P2: a resumed critique runs against the provider that actually wrote the checkpoint', async () => {
    const h = await createHarness({ implement: noop, review, specify: specScript({}) });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    // An earlier attempt checkpointed a product specification written by claude-code (codex was down then).
    await h.store.saveSpecificationStage(spec.id, 1, 'product', {
      executionId: 'earlier',
      provider: 'claude-code',
      output: product(),
      completedAt: new Date().toISOString(),
    });
    await runJob(h); // codex is healthy again: routing now says author codex, critic claude-code
    expect(h.reviewer.requests.map((r) => r.role)).toEqual([]); // claude-code never critiques its own work
    expect(h.implementer.requests.map((r) => r.role)).toEqual(['business-analyst', 'solution-architect']);
    expect((await h.service.getSpecification(spec.id)).stages.analysis?.provider).toBe('codex');
  });
});

describe('Codex review 6 of PR #4: regressions', () => {
  it('P2: a checkpoint that comes back as a newer run is never adopted by the old run', async () => {
    // Another process cancels and reruns between the guarded checkpoint write and the read-back.
    class Interleaved extends InMemoryFactoryStore {
      onFirstSave: (() => Promise<void>) | null = null;
      override async saveSpecificationStage(
        ...a: Parameters<InMemoryFactoryStore['saveSpecificationStage']>
      ) {
        const saved = await super.saveSpecificationStage(...a);
        if (saved && this.onFirstSave) {
          const hook = this.onFirstSave;
          this.onFirstSave = null;
          await hook();
          return this.getSpecification(a[0]); // what a separate re-read would return
        }
        return saved;
      }
    }
    const store = new Interleaved();
    const h = await createHarness({ store, implement: noop, review, specify: specScript({}) });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    store.onFirstSave = async () => {
      await store.transitionSpecification(
        spec.id,
        'DRAFTING',
        'CANCELLED',
        makeEvent('specification.transitioned', { projectId: h.projectId, correlationId: 'c' }, 'other-api'),
      );
      await h.service.rerunSpecification(spec.id, 'lead');
    };
    const first = await runJob(h);
    expect(first?.status).toBe('succeeded');
    // The old run stopped after its product stage: run 2 received none of its later stages.
    expect(await h.service.getSpecification(spec.id)).toMatchObject({
      state: 'DRAFTING',
      runNumber: 2,
      stages: {},
    });
    expect(h.reviewer.requests).toHaveLength(0);
    await runJob(h);
    expect(await h.service.getSpecification(spec.id)).toMatchObject({
      state: 'REVIEW_PENDING',
      runNumber: 2,
    });
  });

  it('a human decision applies only to the run it was made on', async () => {
    // The approver's read is stale: it still shows run 1, but run 2 is pending now.
    class StaleRead extends InMemoryFactoryStore {
      stale: Awaited<ReturnType<InMemoryFactoryStore['getSpecification']>> = null;
      override async getSpecification(id: string) {
        const s = this.stale;
        this.stale = null;
        return s ?? super.getSpecification(id);
      }
    }
    const store = new StaleRead();
    const h = await createHarness({ store, implement: noop, review, specify: specScript({}) });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    await runJob(h);
    const run1 = await h.service.getSpecification(spec.id);
    await h.service.rejectSpecification(spec.id, 'other');
    await h.service.rerunSpecification(spec.id, 'other');
    await runJob(h);
    expect(await h.service.getSpecification(spec.id)).toMatchObject({
      state: 'REVIEW_PENDING',
      runNumber: 2,
    });
    store.stale = run1;
    await expect(h.service.approveSpecification(spec.id, 'lead')).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    expect(await h.service.getSpecification(spec.id)).toMatchObject({
      state: 'REVIEW_PENDING',
      runNumber: 2,
    });
    expect(await h.service.listTasks({ projectId: h.projectId })).toEqual([]);
  });
});

describe('Codex review 1 of PR #7: regressions', () => {
  it('P2: a partial reviewer list never makes the author critique its own specification', async () => {
    // The reviewer list names only Codex, which is also the author: Claude Code (healthy, in the
    // implementer list) critiques instead of Codex critiquing itself.
    const h = await createHarness({
      implement: noop,
      review,
      specify: specScript({}),
      config: { providerPreference: ['codex', 'claude-code'], reviewerPreference: ['codex'] },
    });
    await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    expect((await runJob(h))?.status).toBe('succeeded');
    expect(h.implementer.requests.map((r) => r.role)).toEqual(['product-manager', 'solution-architect']);
    expect(h.reviewer.requests.map((r) => r.role)).toEqual(['business-analyst']);
  });
});

describe('M8 live run: how a human decision is recorded', () => {
  it('records approval once, and the status line names the decision rather than the earlier stage', async () => {
    const h = await createHarness({ implement: noop, review, specify: specScript({}) });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    await runJob(h);
    expect((await h.service.getSpecification(spec.id)).outcome.reason).toBe(
      'specification, analysis and plan ready for human approval',
    );
    const { specification } = await h.service.approveSpecification(spec.id, 'lead');
    expect(specification.outcome.reason).toBe('approved: 2 tasks created, 1 decision activated');
    const audit = await h.store.listAudit({ projectId: h.projectId, limit: 1000 });
    const count = (type: string) => audit.filter((e) => e.type === type).length;
    // One task graph, recorded once; the approval's own record is a specification event.
    expect(count('task_graph.created')).toBe(1);
    expect(count('specification.tasks.created')).toBe(1);
    expect(audit.find((e) => e.type === 'specification.tasks.created')).toMatchObject({
      workflowId: spec.id,
      payload: { specification: 'SPEC-001', decisions: 1 },
    });

    const s2 = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    await runJob(h);
    expect((await h.service.rejectSpecification(s2.id, 'lead', { note: 'too broad' })).outcome.reason).toBe(
      'rejected: too broad',
    );
    const s3 = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    expect((await h.service.cancelSpecification(s3.id, 'lead')).outcome.reason).toBe('cancelled');
  });
});

describe('a specification execution interrupted from outside', () => {
  it('keeps the specification DRAFTING, retries the job and resumes after the completed stages', async () => {
    const script = specScript({});
    let analyses = 0;
    const h = await createHarness({
      implement: noop,
      review,
      specify: (req) =>
        req.role === 'business-analyst' && analyses++ === 0
          ? {
              status: 'failed',
              error: {
                code: 'EXECUTION_INTERRUPTED',
                message: 'codex was interrupted (exit 143)',
                retryable: true,
              },
            }
          : script(req),
    });
    const spec = await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'pm');
    const job = await h.store.claimJob('w1', 60_000);
    await new JobWorker(h.store, h.orchestrator, {
      owner: 'w1',
      retryBaseMs: 0,
      specifications: h.specifications,
    }).process(job!);
    expect(await h.store.getJob(job!.id)).toMatchObject({ status: 'queued', attempts: 1 });
    expect((await h.service.getSpecification(spec.id)).state).toBe('DRAFTING'); // never FAILED

    expect((await runJob(h))?.status).toBe('succeeded');
    expect((await h.service.getSpecification(spec.id)).state).toBe('REVIEW_PENDING');
    // The product stage was checkpointed: only the interrupted analysis ran again.
    expect(requests(h).filter((r) => r.role === 'product-manager')).toHaveLength(1);
    expect(requests(h).filter((r) => r.role === 'business-analyst')).toHaveLength(2);
  });
});
