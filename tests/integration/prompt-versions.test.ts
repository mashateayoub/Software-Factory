import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import { PROMPT_TEMPLATES, promptChecksum } from '@factory/domain';
import {
  InMemoryFactoryStore,
  ensurePrompts,
  type FactoryStore,
  type PromptSeed,
} from '@factory/orchestration';
import { buildPrompt } from '@factory/provider-sdk';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  changesRequired,
  createHarness,
  implReport,
  multiplyTask,
} from '../support/harness.js';

const seed = (id: string, content: string): PromptSeed => ({
  id,
  description: 'd',
  variables: [],
  content,
  checksum: promptChecksum(content),
});
const writes = () => ({
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
});

describe('prompt versions in a run', () => {
  it('a run keeps the versions it started with while another is activated; the next run uses the new one', async () => {
    const store = new InMemoryFactoryStore();
    await ensurePrompts(store);
    const h = await createHarness({
      store,
      implement: () => writes(),
      review: (req, i) => {
        if (i === 0) {
          // Someone activates another text in the middle of the run.
          const content = 'ANOTHER WAY TO IMPLEMENT';
          store.prompts.push({
            ...seed('mode.implement', content),
            template: 'mode.implement',
            version: 2,
            author: 'lead',
            status: 'candidate',
            createdAt: '',
          });
          // Only a promoted version from outside the repository is loaded.
          store.promotions.push({
            id: 'promotion',
            template: 'mode.implement',
            version: 2,
            checksum: promptChecksum(content),
            proposalId: 'proposal',
            experimentId: 'experiment',
            promotedBy: 'lead',
            promotedAt: '',
            rolledBackAt: null,
          });
          void store.activatePromptVersion('mode.implement', 2); // in memory: done before it returns
        }
        return { structuredOutput: i === 0 ? changesRequired() : approve(req.acceptanceCriteria) };
      },
    });
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    expect(await h.service.runNow(t.id)).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 1 });
    const implementations = () =>
      h.implementer.requests.filter((r) => r.mode === 'implement').map(buildPrompt);
    expect(implementations()).toHaveLength(2);
    for (const p of implementations()) expect(p).not.toContain('ANOTHER WAY');

    const [a] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    await h.service.decideApproval(a!.id, 'reject', 'me', null);
    await h.service.retryTask(t.id, 'me');
    await h.service.runNow(t.id);
    expect(implementations().at(-1)).toContain('ANOTHER WAY TO IMPLEMENT');

    // Every execution names the exact versions it was given, and the audit trail does too.
    const d = await h.service.taskDetail(t.id);
    const versions = (mode: string) =>
      d.executions
        .filter((e) => e.mode === mode)
        .map((e) => e.prompts!.map((p) => `${p.template}@${p.version}`));
    expect(versions('implement')).toEqual([
      ['policy.task@null', 'mode.implement@1'],
      ['policy.task@null', 'mode.implement@1'],
      ['policy.task@null', 'mode.implement@2'],
    ]);
    expect(versions('review')[0]).toEqual(['policy.task@null', 'mode.review@1', 'review.rubric@1']);
    const started = d.audit.find((e) => e.type === 'agent.execution.started')!;
    expect(started.payload.prompts).toEqual(d.executions[0]!.prompts);
    const used = d.executions[0]!.prompts![1]!;
    const text = await h.service.getPrompt(used.template, used.version!);
    expect(text.checksum).toBe(used.checksum);
    expect(text.content).toContain('You are IMPLEMENTING');
  });

  it('safety policy is not a template', () => {
    expect(PROMPT_TEMPLATES.some((t) => /overrides every other instruction source/.test(t.content))).toBe(
      false,
    );
    expect(PROMPT_TEMPLATES.some((t) => t.id.startsWith('policy'))).toBe(false);
  });
});

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = enabled ? new PrismaClient() : (undefined as unknown as PrismaClient);
const stores: Array<[string, () => FactoryStore]> = [
  ['memory', () => new InMemoryFactoryStore()],
  ...(enabled
    ? ([['PostgreSQL', () => new PrismaFactoryStore(prisma)]] as Array<[string, () => FactoryStore]>)
    : []),
];
describe.each(stores)('prompt store: %s', (_name, make) => {
  it('seeds, versions, goes back, and pins a run once', async () => {
    const store = make();
    const id = `test.${randomUUID()}`;
    const of = async () =>
      (await store.listPromptVersions()).filter((v) => v.template === id).map((v) => [v.version, v.status]);
    // Several processes starting at once create one version.
    await Promise.all([1, 2, 3].map(() => store.seedPrompts([seed(id, 'a')])));
    expect(await of()).toEqual([[1, 'active']]);
    await store.seedPrompts([seed(id, 'b')]);
    expect(await of()).toEqual([
      [1, 'retired'],
      [2, 'active'],
    ]);
    await store.seedPrompts([seed(id, 'a')]);
    expect(await of()).toEqual([
      [1, 'active'],
      [2, 'retired'],
    ]);
    await expect(store.activatePromptVersion(id, 9)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await of()).toEqual([
      [1, 'active'],
      [2, 'retired'],
    ]);

    const run = randomUUID();
    expect(await store.pinPrompts(run, 1, { [id]: 1 })).toEqual({ [id]: 1 });
    expect(await store.pinPrompts(run, 1, { [id]: 2 })).toEqual({ [id]: 1 });
    expect(await store.pinPrompts(run, 2, { [id]: 2 })).toEqual({ [id]: 2 });
  });
});

describe.skipIf(!enabled)('prompt versions are protected by PostgreSQL itself', () => {
  afterAll(async () => prisma.$disconnect());
  it('refuses a second active version, any change of text, and every delete', async () => {
    const store = new PrismaFactoryStore(prisma);
    const id = `test.${randomUUID()}`;
    await store.seedPrompts([seed(id, 'a')]);
    await store.seedPrompts([seed(id, 'b')]);
    const key = { template_version: { template: id, version: 1 } };
    await expect(prisma.promptVersion.update({ where: key, data: { status: 'active' } })).rejects.toThrow();
    await expect(prisma.promptVersion.update({ where: key, data: { content: 'x' } })).rejects.toThrow(
      /cannot be changed/,
    );
    await expect(prisma.promptVersion.delete({ where: key })).rejects.toThrow(/cannot be deleted/);
    await expect(prisma.promptVersion.update({ where: key, data: { status: 'odd' } })).rejects.toThrow();
  });
});
