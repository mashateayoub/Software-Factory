// A person edits a specification while it waits for approval (#71).
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentExecutionRequest, ArchitectureDesign, ProductSpec } from '@factory/contracts';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import { InMemoryFactoryStore, JobWorker, type FactoryStore } from '@factory/orchestration';
import { detailed } from '../support/design.js';
import { approve, createHarness, type Harness } from '../support/harness.js';

const requirement = (id: string, statement: string, criterion: string) => ({
  id,
  kind: 'functional',
  statement,
  priority: 'must',
  acceptanceCriteria: [criterion],
  rationale: 'core',
  sources: ['idea'],
});
const PRODUCT = {
  title: 'Notes',
  problem: 'p',
  vision: 'v',
  targetUsers: ['u'],
  requirements: [
    requirement('FR-1', 'Notes can be searched', 'searchNotes() without a query returns every note'),
    requirement('FR-2', 'Notes can be removed', 'a removed note is gone'),
  ],
  successMetrics: [],
  assumptions: [],
  outOfScope: [],
  openQuestions: ['What does an empty query do?', 'Is removal permanent?'],
} as unknown as ProductSpec;
const planned = (ref: string, requirementIds: string[], dependsOn: string[] = []) => ({
  ref,
  title: `Task ${ref}`,
  kind: 'feature',
  role: 'backend-engineer',
  objective: `Implement ${ref}`,
  acceptanceCriteria: ['tests pass'],
  allowedPaths: ['src/**'],
  dependsOn,
  requirementIds,
});
const DESIGN = detailed({
  summary: 's',
  components: [],
  decisions: [],
  risks: [],
  tasks: [planned('search', ['FR-1']), planned('remove', ['FR-2'], ['search'])],
});
const sound = { verdict: 'sound', summary: 'ok', findings: [], edgeCases: [] };

/**
 * Everything in PostgreSQL except the jobs. The queue is one table that another test file, running at
 * the same time, also claims from.
 */
function privateQueue(store: FactoryStore): FactoryStore {
  const jobs = new InMemoryFactoryStore();
  return new Proxy(store, {
    get(target, name) {
      const from = String(name).endsWith('Job') ? jobs : target;
      const value = Reflect.get(from, name) as unknown;
      return typeof value === 'function' ? (value.bind(from) as unknown) : value;
    },
  });
}

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = enabled ? new PrismaClient() : (undefined as unknown as PrismaClient);
const stores: Array<[string, () => FactoryStore]> = [
  ['memory', () => new InMemoryFactoryStore()],
  ...(enabled
    ? ([['PostgreSQL', () => privateQueue(new PrismaFactoryStore(prisma))]] as Array<
        [string, () => FactoryStore]
      >)
    : []),
];

describe.each(stores)('editing a specification before approval: %s', (_name, make) => {
  afterAll(async () => {
    if (enabled) await prisma.$disconnect();
  });

  let analyst: (call: number, req: AgentExecutionRequest) => unknown;
  const work = async (h: Harness) => {
    const job = (await h.store.claimJob('w', 60_000))!;
    await new JobWorker(h.store, h.orchestrator, {
      owner: 'w',
      specifications: h.specifications,
      retryBaseMs: 0,
    }).process(job);
    return h.store.getJob(job.id);
  };
  const pending = async (constraints: string[] = [], first: typeof analyst = () => sound) => {
    let calls = 0;
    analyst = first;
    const h = await createHarness({
      store: make(),
      implement: () => ({ edits: [{ path: 'src/notes.js', content: 'export const notes = [];\n' }] }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
      specify: (req) => ({
        structuredOutput:
          req.role === 'product-manager'
            ? PRODUCT
            : req.role === 'business-analyst'
              ? analyst(calls++, req)
              : DESIGN,
      }),
    });
    const spec = await h.service.createSpecification(
      {
        projectId: h.projectId,
        title: 'Notes',
        idea: 'Search and remove notes',
        ...(constraints.length ? { intake: { constraints } } : {}),
      },
      'owner',
    );
    await work(h);
    expect((await h.service.getSpecification(spec.id)).state).toBe('REVIEW_PENDING');
    return { h, id: spec.id };
  };
  const edited = (over: { product?: Partial<ProductSpec>; design?: Partial<ArchitectureDesign> } = {}) => ({
    product: { ...structuredClone(PRODUCT), ...over.product },
    design: { ...structuredClone(DESIGN), ...over.design },
  });
  const corrected = () => {
    const e = edited();
    e.product.requirements[0]!.acceptanceCriteria = ['searchNotes() without a query throws'];
    return e;
  };

  it('tasks are created from the edited version, with the corrections and answers they need', async () => {
    const { h, id } = await pending();
    const e = corrected();
    e.design.tasks[0]!.allowedPaths = ['src/search.js'];
    e.design.tasks[0]!.title = 'Search notes';
    const d = await h.service.editSpecification(id, 'lead', {
      revision: 0,
      ...e,
      answers: [{ question: 'What does an empty query do?', answer: ' It throws ' }],
    });
    expect(d.specification).toMatchObject({ state: 'REVIEW_PENDING', revision: 1 });
    expect(d.issues).toEqual([]);
    expect(d.product!.requirements[0]!.acceptanceCriteria).toEqual(['searchNotes() without a query throws']);
    // The agents' own version is kept, next to exactly what was changed.
    expect(d.agents.product).toEqual(PRODUCT);
    expect(d.changes).toEqual([
      {
        area: 'requirement',
        id: 'FR-1',
        field: 'acceptanceCriteria',
        from: ['searchNotes() without a query returns every note'],
        to: ['searchNotes() without a query throws'],
      },
      { area: 'task', id: 'search', field: 'title', from: 'Task search', to: 'Search notes' },
      { area: 'task', id: 'search', field: 'allowedPaths', from: ['src/**'], to: ['src/search.js'] },
      {
        area: 'answer',
        id: 'What does an empty query do?',
        field: null,
        from: null,
        to: { question: 'What does an empty query do?', answer: 'It throws' },
      },
    ]);
    const audit = (await h.store.listAudit({ projectId: h.projectId })).find(
      (x) => x.type === 'specification.edited',
    )!;
    expect(audit).toMatchObject({ actor: 'lead', payload: { revision: 1, changes: d.changes, issues: [] } });

    const { tasks } = await h.service.approveSpecification(id, 'lead', { revision: 1 });
    const [search, remove] = tasks.map((t) => t.task);
    expect(search).toMatchObject({ title: 'Search notes', allowedPaths: ['src/search.js'] });
    expect(search!.description).toContain('searchNotes() without a query throws');
    expect(search!.description).toContain('Answer: It throws');
    // Only the tasks of a corrected requirement repeat it; answers go to every task.
    expect(remove!.description).not.toContain('searchNotes()');
    expect(remove!.description).toContain('Answer: It throws');
  });

  it('an unedited specification is approved as before, and its tasks say nothing new', async () => {
    const { h, id } = await pending();
    const { tasks } = await h.service.approveSpecification(id, 'lead');
    expect(tasks[0]!.task.description).toBe(
      'From SPEC-001 (Notes). Implements:\n- FR-1: Notes can be searched',
    );
  });

  it('an edit that breaks the plan is kept but cannot be approved until it is fixed', async () => {
    const { h, id } = await pending();
    const broken = edited({ design: { tasks: [DESIGN.tasks[0]!] } });
    const d = await h.service.editSpecification(id, 'lead', { revision: 0, ...broken });
    expect(d.issues).toMatchObject([{ code: 'uncovered-requirement' }]);
    await expect(h.service.approveSpecification(id, 'lead', { revision: 1 })).rejects.toThrow(
      /plan is invalid/,
    );
    expect(await h.store.listTasks({ projectId: h.projectId })).toEqual([]);

    const fixed = await h.service.editSpecification(id, 'lead', { revision: 1, ...edited() });
    expect(fixed).toMatchObject({ issues: [], changes: [], specification: { revision: 2 } });
    await h.service.approveSpecification(id, 'lead', { revision: 2 });
  });

  it('refuses text that is not a specification, and an answer to a question nobody asked', async () => {
    const { h, id } = await pending();
    const e = edited();
    e.product.requirements[0]!.acceptanceCriteria = [];
    await expect(h.service.editSpecification(id, 'lead', { revision: 0, ...e })).rejects.toThrow();
    await expect(
      h.service.editSpecification(id, 'lead', {
        revision: 0,
        ...edited(),
        answers: [{ question: 'Other?', answer: 'x' }],
      }),
    ).rejects.toThrow(/not an open question/);
    expect((await h.service.getSpecification(id)).revision).toBe(0);
  });

  it('nobody overwrites an edit they have not seen, also when both save at the same moment', async () => {
    const { h, id } = await pending();
    const save = (who: string) => {
      const e = edited();
      e.product.vision = who;
      return h.service.editSpecification(id, who, { revision: 0, ...e });
    };
    const results = await Promise.allSettled([save('a'), save('b'), save('c')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results)
      if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'INVALID_TRANSITION' });
    const edits = (await h.store.listAudit({ projectId: h.projectId })).filter(
      (e) => e.type === 'specification.edited',
    );
    expect(edits).toHaveLength(1);
    await expect(save('late')).rejects.toThrow(/changed since you opened it/);
  });

  it('nobody approves an edit they have not seen', async () => {
    const { h, id } = await pending();
    await h.service.editSpecification(id, 'lead', { revision: 0, ...corrected() });
    await expect(h.service.approveSpecification(id, 'me')).rejects.toThrow(/was edited by lead/);
    await expect(h.service.approveSpecification(id, 'me', { revision: 0 })).rejects.toThrow(/changed since/);

    // An edit saved while an approval is being processed: one of the two wins, never a mix.
    const next = corrected();
    next.design.tasks[0]!.title = 'Newer title';
    const [approval, edit] = await Promise.allSettled([
      h.service.approveSpecification(id, 'me', { revision: 1 }),
      h.service.editSpecification(id, 'lead', { revision: 1, ...next }),
    ]);
    expect([approval.status, edit.status].sort()).toEqual(['fulfilled', 'rejected']);
    const titles = (await h.store.listTasks({ projectId: h.projectId })).map((t) => t.title);
    expect(titles).not.toContain('Newer title');
    expect(titles).toHaveLength(approval.status === 'fulfilled' ? 2 : 0);
  });

  it('cannot be edited after the decision; a new run starts without the old edit', async () => {
    const { h, id } = await pending();
    await h.service.editSpecification(id, 'lead', { revision: 0, ...corrected() });
    await h.service.rejectSpecification(id, 'lead', {});
    await expect(h.service.editSpecification(id, 'lead', { revision: 1, ...edited() })).rejects.toMatchObject(
      { code: 'INVALID_TRANSITION' },
    );
    await h.service.rerunSpecification(id, 'lead', {});
    expect(await h.service.getSpecification(id)).toMatchObject({ edit: null, check: null });
  });

  it('Codex review of PR #88: a version seen in an earlier run can neither overwrite nor approve a newer run', async () => {
    const { h, id } = await pending();
    // Opened at this revision; then someone rejects it and runs it again.
    const opened = (await h.service.getSpecification(id)).revision;
    await h.service.rejectSpecification(id, 'lead', {});
    await h.service.rerunSpecification(id, 'lead', {});
    await work(h);
    const next = await h.service.getSpecification(id);
    expect(next).toMatchObject({ state: 'REVIEW_PENDING', runNumber: 2 });
    await expect(
      h.service.editSpecification(id, 'late', { revision: opened, ...corrected() }),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    await expect(h.service.approveSpecification(id, 'late', { revision: opened })).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });

    // The new run itself can be edited and approved, and an unedited one needs no revision.
    const d = await h.service.editSpecification(id, 'lead', { revision: next.revision, ...corrected() });
    expect(d.specification.revision).toBeGreaterThan(next.revision);
    await h.service.approveSpecification(id, 'lead', { revision: d.specification.revision });
  });

  it('the analyst checks the edited text on request, and its result replaces the old analysis', async () => {
    const { h, id } = await pending();
    await expect(h.service.checkSpecification(id, 'lead')).rejects.toThrow(/only an edited/);
    await h.service.editSpecification(id, 'lead', { revision: 0, ...corrected() });
    let seen = '';
    analyst = (_i, req) => {
      seen = JSON.stringify(req.context);
      return { ...sound, summary: 'checked the edit' };
    };
    expect((await h.service.checkSpecification(id, 'lead')).check).toMatchObject({ status: 'queued' });
    await expect(h.service.checkSpecification(id, 'lead')).rejects.toThrow(/already checked/);
    expect((await work(h))?.status).toBe('succeeded');
    expect(seen).toContain('without a query throws');
    const d = await h.service.specificationDetail(id);
    expect(d.specification).toMatchObject({
      state: 'REVIEW_PENDING',
      check: { status: 'done', revision: 1 },
    });
    expect(d.analysis!.summary).toBe('checked the edit');
    expect(d.agents.analysis!.summary).toBe('ok');
    // By the provider that did not write the original.
    expect(d.specification.check!.provider).not.toBe(d.specification.stages.product!.provider);

    // A further edit makes the check out of date.
    await h.service.editSpecification(id, 'lead', { revision: 1, ...edited() });
    const after = await h.service.specificationDetail(id);
    expect(after.specification.check).toBeNull();
    expect(after.analysis!.summary).toBe('ok');
  });

  it('a check of a version that was edited meanwhile is dropped; a failed one can be repeated', async () => {
    const { h, id } = await pending();
    await h.service.editSpecification(id, 'lead', { revision: 0, ...corrected() });
    await h.service.checkSpecification(id, 'lead');
    await h.service.editSpecification(id, 'lead', { revision: 1, ...edited() });
    expect((await work(h))?.status).toBe('succeeded'); // nothing to do
    expect((await h.service.getSpecification(id)).check).toBeNull();

    analyst = () => ({ nonsense: randomUUID() });
    await h.service.checkSpecification(id, 'lead');
    await work(h);
    expect(await h.service.getSpecification(id)).toMatchObject({
      state: 'REVIEW_PENDING',
      check: { status: 'failed', reason: expect.stringContaining('does not match its schema') },
    });
    analyst = () => sound;
    await h.service.checkSpecification(id, 'lead');
    await work(h);
    expect((await h.service.getSpecification(id)).check).toMatchObject({ status: 'done', revision: 2 });
  });

  // #165: what people settle is numbered, stays with the specification and reaches every agent.
  const mapped = (...entries: Array<[string, string[]]>) => ({
    ...sound,
    decisions: entries.map(([id, requirementIds]) => ({ id, requirementIds, note: `about ${id}` })),
  });
  const writers = (h: Harness) =>
    [...h.implementer.requests, ...h.reviewer.requests].filter((r) => r.mode === 'specify');

  it('a decision no requirement carries causes the one revision, and the approver sees what is left', async () => {
    const { h, id } = await pending(['No new packages', 'Search ignores case'], (call) =>
      call === 0 ? mapped(['D-1', ['FR-1']]) : mapped(['D-1', ['FR-1']], ['D-2', ['FR-99']]),
    );
    const { specification, decisions } = await h.service.specificationDetail(id);
    expect(Object.keys(specification.stages)).toEqual(expect.arrayContaining(['revision', 're-analysis']));
    expect(specification.decisions).toMatchObject([
      { id: 'D-1', kind: 'constraint', text: 'No new packages', by: 'owner', run: 1 },
      { id: 'D-2', kind: 'constraint', text: 'Search ignores case' },
    ]);
    // A requirement that does not exist carries nothing.
    expect(decisions.map((d) => [d.id, d.status, d.requirementIds])).toEqual([
      ['D-1', 'covered', ['FR-1']],
      ['D-2', 'uncovered', []],
    ]);
    const revision = writers(h).filter((r) => r.role === 'product-manager')[1]!;
    const missing = revision.context.find((c) => c.title.startsWith('Decisions of the person responsible'))!;
    expect(missing).toMatchObject({ trusted: true, content: '- D-2 (constraint): Search ignores case' });
    // Every role is given the decisions, the critic too.
    for (const r of writers(h)) expect(r.taskSpecification).toContain('- D-1 (constraint): No new packages');
  });

  it('answers become decisions; tasks and reviewers get those that concern them', async () => {
    const { h, id } = await pending(['Search ignores case'], () => mapped(['D-1', ['FR-1']]));
    const question = 'Is removal permanent?';
    const save = (revision: number, ...answers: string[]) =>
      h.service.editSpecification(id, 'lead', {
        revision,
        ...edited(),
        answers: answers.map((answer) => ({ question, answer })),
      });
    expect((await save(0, 'Yes')).decisions).toMatchObject([
      { id: 'D-1', status: 'covered' },
      { id: 'D-2', kind: 'answer', question, text: 'Yes', by: 'lead', status: 'unchecked' },
    ]);
    // Once the requirement that carries it is edited, nobody knows until the analyst looks again.
    const other = edited();
    other.product.requirements[0]!.acceptanceCriteria = ['Something else'];
    const moved = await h.service.editSpecification(id, 'lead', { revision: 1, ...other, answers: [] });
    expect(moved.decisions).toMatchObject([{ id: 'D-1', status: 'unchecked', requirementIds: [] }]);
    await save(2, 'Yes');
    expect((await save(3, 'No, for a month')).decisions[1]).toMatchObject({
      id: 'D-2',
      text: 'No, for a month',
    });

    const { tasks } = await h.service.approveSpecification(id, 'lead', { revision: 4 });
    const [search, remove] = tasks.map((t) => t.task);
    expect(search!.description).toContain('- D-1 (constraint): Search ignores case');
    expect(search!.description).toContain(`- D-2 (answer). Question: ${question}\n  Answer: No, for a month`);
    expect(search!.acceptanceCriteria.at(-1)).toMatch(/decisions in the description are followed: D-1, D-2$/);
    // D-1 belongs to FR-1, which the other task has nothing to do with.
    expect(remove!.description).not.toContain('D-1');
    expect(remove!.acceptanceCriteria.at(-1)).toMatch(/followed: D-2$/);
  });

  it('decisions survive a new run; each item of the note is one', async () => {
    const { h, id } = await pending(['No new packages'], () => mapped(['D-1', ['FR-1']]));
    await h.service.editSpecification(id, 'lead', {
      revision: 0,
      ...edited(),
      answers: [{ question: 'Is removal permanent?', answer: 'Yes' }],
    });
    await h.service.rejectSpecification(id, 'lead', { note: 'not yet' });
    analyst = () => mapped(['D-1', ['FR-1']], ['D-2', ['FR-2']], ['D-3', ['FR-1']], ['D-4', ['FR-2']]);
    await h.service.rerunSpecification(id, 'lead', {
      note: 'Please change:\n- Search by tag too\n- Removal asks first,\n  every time',
    });
    await work(h);
    const { decisions } = await h.service.specificationDetail(id);
    expect(decisions.map((d) => [d.id, d.kind, d.text, d.run, d.status])).toEqual([
      ['D-1', 'constraint', 'No new packages', 1, 'covered'],
      ['D-2', 'answer', 'Yes', 1, 'covered'],
      ['D-3', 'note', 'Search by tag too', 2, 'covered'],
      ['D-4', 'note', 'Removal asks first,\n  every time', 2, 'covered'],
    ]);
    const last = writers(h).at(-1)!;
    for (const d of ['No new packages', 'Answer: Yes', 'Search by tag too', 'Removal asks first'])
      expect(last.taskSpecification).toContain(d);
  });

  it('the reviewer of a task is told what the other tasks of the specification deliver', async () => {
    const { h, id } = await pending();
    const { tasks } = await h.service.approveSpecification(id, 'lead');
    await h.service.runNow(tasks[0]!.task.id);
    const { context } = [...h.implementer.requests, ...h.reviewer.requests].find((r) => r.mode === 'review')!;
    const others = context.find((c) => c.title.startsWith('Other tasks of the same specification'))!;
    expect(others.content).toContain(`${tasks[1]!.task.key} (BLOCKED): Task remove`);
    expect(others.content).toContain('Requirements: FR-2');
    expect(others.content).not.toContain('Task search');
  });
});
