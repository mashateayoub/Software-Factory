import { chmodSync, cpSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { PrismaFactoryStore } from '@factory/db';
import {
  Experiments,
  Improvements,
  InMemoryFactoryStore,
  RunPrompts,
  makeEvent,
  type FactoryStore,
} from '@factory/orchestration';
import type { MockScript } from '@factory/mock-provider';
import { actorOf } from '../../apps/api/src/http.js';
import { BROKEN, BUDGET, FIXED, createDataset, createEvaluation } from '../support/evaluation.js';
import { approve, implReport } from '../support/harness.js';

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = enabled ? new PrismaClient() : undefined;

/** Six held-out cases of one task, and one `dev` case: enough that a clear difference is not chance. */
function dataset(): string {
  const root = createDataset();
  const cases = join(root, 'tiny', 'v1', 'cases');
  const source = join(cases, 'fix-double');
  const definition = JSON.parse(readFileSync(join(source, 'case.json'), 'utf8'));
  for (const id of ['dev-1', 'held-1', 'held-2', 'held-3', 'held-4', 'held-5', 'held-6']) {
    cpSync(source, join(cases, id), { recursive: true });
    const split = id.startsWith('dev') ? 'dev' : 'held-out';
    writeFileSync(join(cases, id, 'case.json'), JSON.stringify({ ...definition, id, title: id, split }));
  }
  rmSync(source, { recursive: true });
  rmSync(join(cases, 'review-double'), { recursive: true });
  return root;
}

/** Takes away, or gives back, the right to write anywhere under a folder. */
const setWritable = (path: string, change: 'a-w' | 'u+w') => {
  const mode = statSync(path).mode;
  const next = change === 'a-w' ? mode & ~0o222 : mode | 0o200;
  if (change === 'u+w') chmodSync(path, next);
  if (statSync(path).isDirectory())
    for (const name of readdirSync(path)) setWritable(`${path}/${name}`, change);
  if (change === 'a-w') chmodSync(path, next);
};

/** Solves the task only when its instructions say what `knows` asks for. */
const agent =
  (knows: (everything: string) => boolean): MockScript =>
  (req) =>
    req.mode === 'review'
      ? { structuredOutput: approve(req.acceptanceCriteria) }
      : {
          edits: [
            {
              path: 'src/double.js',
              content: knows(JSON.stringify(req)) ? FIXED : `// not yet\n${BROKEN}`,
            },
          ],
          structuredOutput: implReport(),
        };

const start = (over: Record<string, unknown> = {}) => ({
  split: 'held-out',
  dataset: 'tiny',
  version: 'v1',
  implementer: 'codex',
  reviewer: 'claude-code',
  budget: BUDGET,
  ...over,
});

describe.each([
  ['memory', () => new InMemoryFactoryStore() as FactoryStore],
  ...(prisma ? [['PostgreSQL', () => new PrismaFactoryStore(prisma) as FactoryStore] as const] : []),
] as const)('experiments and promotion: %s', (_name, make) => {
  const setup = async (rule: (hasIt: boolean) => boolean, author = 'alice') => {
    // Its own sentence for every test: a shared database keeps what earlier ones promoted.
    const good = `Read the tests before changing anything (${randomUUID()}).`;
    const knows = (text: string) => rule(text.includes(good));
    const store = make();
    const e = createEvaluation({ store, codex: agent(knows), claude: agent(knows), datasetsDir: dataset() });
    const improvements = new Improvements(store);
    const experiments = new Experiments(store, e.runner, improvements);
    const base = (await RunPrompts.forRun(store, randomUUID(), 1)).compose().render('mode.implement');
    const p = await improvements.create(
      {
        target: 'mode.implement',
        content: `${base}\n${good}`,
        title: 'Read the tests first',
        hypothesis: 'more tasks solved',
        metric: 'first_pass_rate',
        expected: { direction: 'increase', by: 0.2 },
        rollback: 'activate the previous version',
      },
      author,
    );
    return { ...e, store, improvements, experiments, base, proposal: p };
  };
  const finish = async (x: Awaited<ReturnType<typeof setup>>) => {
    await x.drain();
    return (await x.experiments.list(x.proposal.id))[0]!;
  };

  // Promotion changes the active template of the whole store, which other test files share on PostgreSQL;
  // the store's own promotion step is tested there on a template of its own (prompt-versions.test.ts).
  it.runIf(_name === 'memory')(
    'promotes a better candidate only after a held-out experiment and a person',
    async () => {
      const x = await setup((hasIt) => hasIt);
      const { experiments, proposal } = x;
      await expect(experiments.approve(proposal.id, 'bob')).rejects.toThrow(/no held-out experiment/);
      await expect(experiments.promote(proposal.id, 'bob')).rejects.toThrow(/only an approved one/);

      // While working on it: a dev run leaves the proposal a draft and proves nothing.
      await experiments.start(proposal.id, start({ split: 'dev' }), 'alice');
      expect((await finish(x)).passed).toBe(false);
      expect((await x.improvements.find(proposal.id)).state).toBe('draft');

      // A run that keeps the version it started with, across the promotion.
      const running = randomUUID();
      await RunPrompts.forRun(x.store, running, 1);

      await experiments.start(proposal.id, start(), 'alice');
      await expect(experiments.approve(proposal.id, 'bob')).rejects.toThrow(/still running/);
      const view = await finish(x);
      expect(view.decision).toMatchObject({ outcome: 'better', failedLimits: [], cases: 6 });
      expect(view.differences).toHaveLength(1);
      expect(view.differences[0]).toMatch(/^mode\.implement: /);
      expect((await x.improvements.find(proposal.id)).state).toBe('evaluated');
      await expect(experiments.start(proposal.id, start(), 'alice')).rejects.toThrow(/cannot be tried/);

      await expect(experiments.approve(proposal.id, 'agent:codex')).rejects.toThrow(/only a person/);
      const approved = await experiments.approve(proposal.id, 'bob');
      expect(approved.approval).toMatchObject({ by: 'bob', experimentId: view.run.id });
      const done = await experiments.promote(proposal.id, 'bob');
      expect(done).toMatchObject({
        template: 'mode.implement',
        proposalId: proposal.id,
        checksum: proposal.checksum,
      });

      const before = (await RunPrompts.forRun(x.store, running, 1)).compose();
      before.render('mode.implement');
      const fresh = (await RunPrompts.forRun(x.store, randomUUID(), 1)).compose();
      expect(fresh.render('mode.implement')).toBe(proposal.content);
      const old = (await RunPrompts.forRun(x.store, running, 1)).compose();
      expect(old.render('mode.implement')).toBe(x.base);
      // From an execution's prompt version back to the problem it came from.
      const audit = (
        await x.store.listAudit({ projectId: '00000000-0000-0000-0000-000000000001', limit: 500 })
      ).find((a) => a.type === 'improvement.promoted' && a.payload.proposalId === proposal.id)!;
      expect(audit.payload).toMatchObject({
        experimentId: view.run.id,
        approvedBy: 'bob',
        template: 'mode.implement',
      });
      await x.store.activatePromptVersion('mode.implement', before.refs()[0]!.version!);
    },
    180_000,
  );

  it.each([
    ['worse', (hasIt: boolean) => !hasIt, 'worse'],
    ['equal', () => true, 'inconclusive'],
  ])(
    'refuses a %s candidate, and does not spend the held-out cases twice',
    async (_what, knows, outcome) => {
      const x = await setup(knows);
      await x.experiments.start(x.proposal.id, start(), 'alice');
      const view = await finish(x);
      expect(view.decision!.outcome).toBe(outcome);
      expect(view.passed).toBe(false);
      await expect(x.experiments.approve(x.proposal.id, 'bob')).rejects.toThrow(/does not support it/);
      await expect(x.experiments.start(x.proposal.id, start(), 'alice')).rejects.toThrow(/cannot be tried/);
    },
    180_000,
  );

  it('does not count an approval for a text that was changed afterwards', async () => {
    const x = await setup((hasIt) => hasIt);
    await x.experiments.start(x.proposal.id, start(), 'alice');
    await finish(x);
    await x.experiments.approve(x.proposal.id, 'bob');
    // A direct change in the store, as nothing else can edit an approved proposal.
    const p = await x.improvements.find(x.proposal.id);
    await expect(x.improvements.edit(p.id, { content: 'x' }, 'mallory')).rejects.toThrow(/only a draft/);
    const content = `${p.content}\nAnd something nobody tried.`;
    await x.store.updateProposal(
      p.id,
      'approved',
      { content },
      makeEvent('improvement.updated', { projectId: p.id, correlationId: 'test' }, 'mallory', {}),
    );
    await expect(x.experiments.promote(p.id, 'bob')).rejects.toThrow(
      /no held-out|does not support|another text/,
    );
  }, 180_000);

  it('treats a caller who says it is an agent as one, however it arrives', async () => {
    const x = await setup((hasIt) => hasIt);
    await x.experiments.start(x.proposal.id, start(), 'alice');
    await finish(x);
    for (const name of ['agent:codex', 'agent:claude-code'])
      await expect(
        x.experiments.approve(x.proposal.id, actorOf({ 'x-factory-actor': name })),
      ).rejects.toThrow(/only a person/);
    await expect(
      x.improvements.create({ target: 'mode.plan', content: 'x', title: 't' }, 'repository'),
    ).rejects.toThrow(/not a name/);
  }, 180_000);

  it('lets only one of two retries use the held-out cases', async () => {
    const x = await setup((hasIt) => hasIt);
    const first = await x.experiments.start(x.proposal.id, start(), 'alice');
    await x.runner.cancel(first.id, 'alice');
    const both = await Promise.allSettled([
      x.experiments.start(x.proposal.id, start(), 'alice'),
      x.experiments.start(x.proposal.id, start(), 'alice'),
    ]);
    const live = (await x.runner.list()).filter(
      (r) => r.request.experiment?.proposalId === x.proposal.id && r.status === 'queued',
    );
    expect(live.length).toBeLessThanOrEqual(1);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(live.length);
  }, 180_000);

  it('counts a model used by one variant only as a difference', async () => {
    const x = await setup((hasIt) => hasIt);
    await x.experiments.start(x.proposal.id, start(), 'alice');
    await finish(x);
    const run = (await x.runner.list()).find((r) => r.request.experiment?.proposalId === x.proposal.id)!;
    const [row] = (await x.store.listEvaluationResults(run.id)).filter((r) => r.variant === 'candidate');
    const [execution] = row!.evidence!.executions;
    await x.store.updateEvaluationResult(row!.id, {
      evidence: {
        ...row!.evidence!,
        executions: [...row!.evidence!.executions, { ...execution!, model: 'another-model' }],
      },
    });
    const view = await x.experiments.view(run);
    expect(view.differences.length).toBeGreaterThan(1);
    expect(view.passed).toBe(false);
  }, 180_000);

  it('refuses what cannot be measured, and a reviewer judging its own proposal', async () => {
    const x = await setup(() => true, 'agent:claude-code');
    await expect(x.experiments.start(x.proposal.id, start(), 'alice')).rejects.toThrow(/ADR 0016/);
    const other = await x.improvements.create(
      { target: 'rule.routing', content: '{"prefer":{"fix":["codex"]}}', title: 'Route fixes' },
      'alice',
    );
    await expect(x.experiments.start(other.id, start(), 'alice')).rejects.toThrow(/does not use/);
    await expect(
      x.runner.start(
        {
          dataset: 'tiny',
          version: 'v1',
          variants: [{ name: 'a', implementer: 'codex' }],
          budget: BUDGET,
          experiment: {},
        },
        'alice',
      ),
    ).rejects.toThrow(/started from its proposal/);
  }, 60_000);
});

describe('the evaluation and its answers', () => {
  it('runs on a dataset nobody can write to', async () => {
    const datasetsDir = dataset();
    setWritable(datasetsDir, 'a-w');
    try {
      const e = createEvaluation({ datasetsDir });
      const run = await e.runner.start(
        {
          dataset: 'tiny',
          version: 'v1',
          cases: ['dev-1'],
          variants: [{ name: 'a', implementer: 'codex' }],
          budget: BUDGET,
        },
        'alice',
      );
      await e.drain();
      expect((await e.runner.get(run.id)).progress).toEqual({ scored: 1, notScored: 0, pending: 0 });
    } finally {
      setWritable(datasetsDir, 'u+w');
    }
  }, 60_000);
});
