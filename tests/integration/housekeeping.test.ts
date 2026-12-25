// Cleaning up finished work, expiring old approvals and putting projects away (#80).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import {
  DEFAULT_CLEANUP,
  Housekeeping,
  InMemoryFactoryStore,
  type FactoryStore,
} from '@factory/orchestration';
import { git } from '@factory/workspace-manager';
import { CORRECT_MATH, approve, createHarness, implReport, multiplyTask } from '../support/harness.js';
import { privateQueue } from '../support/private-queue.js';

const DAY = 24 * 3600_000;
const enabled = Boolean(process.env.DATABASE_URL);
const prisma = enabled ? new PrismaClient() : (undefined as unknown as PrismaClient);

const setup = async (store: FactoryStore = new InMemoryFactoryStore(), config = {}) => {
  const h = await createHarness({
    store,
    config,
    implement: (_r, i) => ({
      edits: [{ path: 'src/math.js', content: `${CORRECT_MATH}// ${i}\n` }],
      structuredOutput: implReport(),
    }),
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
  });
  const keep = new Housekeeping({
    store: h.store,
    bus: h.bus,
    workspaceRoot: h.workspaceRoot,
    artifactRoot: h.artifactRoot,
    defaults: DEFAULT_CLEANUP,
  });
  const run = async (title: string) => {
    const t = await h.service.createTask(multiplyTask(h.projectId, { title }), 'me');
    await h.service.runNow(t.id);
    return h.service.getTask(t.id);
  };
  return { ...h, keep, run };
};

describe('cleanup', () => {
  it('removes exactly what the preview shows, and nothing unfinished, uncommitted, locked or unknown', async () => {
    const h = await setup();
    const cancelled = async (title: string) => {
      const t = await h.run(title);
      await h.service.cancelTask(t.id, 'me');
      return t;
    };
    const clean = await cancelled('clean');
    const dirty = await cancelled('dirty');
    const locked = await cancelled('locked');
    const broken = await cancelled('broken');
    const waiting = await h.run('waiting for approval');
    writeFileSync(join(dirty.worktreePath!, 'notes.txt'), 'not committed');
    const ns = join(locked.worktreePath!, '../..');
    writeFileSync(join(ns, 'locks', `${locked.key}.lock`), '{"owner":"someone","pid":1,"host":"elsewhere"}');
    writeFileSync(join(broken.worktreePath!, '.git'), 'gitdir: /nonexistent\n');
    mkdirSync(join(ns, 'worktrees/TASK-999'), { recursive: true });

    expect((await h.keep.plan()).items).toEqual([]); // finished just now
    const later = Date.now() + 15 * DAY;
    const plan = await h.keep.plan({}, later);
    expect(plan.items).toMatchObject([
      { kind: 'workspace', path: clean.worktreePath, what: `Tiny Repo ${clean.key}` },
    ]);
    expect(plan.bytes).toBeGreaterThan(0);
    expect(Object.fromEntries(plan.kept.map((k) => [k.path.split('/').at(-1), k.reason]))).toEqual({
      [dirty.key]: 'it has uncommitted changes',
      [locked.key]: 'it is locked by a run',
      [broken.key]: expect.stringMatching(/cannot be read|does not know/),
      'TASK-999': 'no task is known for it',
    });
    expect(existsSync(clean.worktreePath!)).toBe(true); // a preview changes nothing

    await expect(h.keep.clean({ token: 'other' }, 'me', later)).rejects.toThrow(/since the preview/);
    const r = await h.keep.clean({ token: plan.token }, 'me', later);
    expect(r.removed.map((i) => i.path)).toEqual(plan.items.map((i) => i.path));
    expect(r.failed).toEqual([]);
    expect(existsSync(clean.worktreePath!)).toBe(false);
    for (const t of [dirty, locked, broken, waiting]) expect(existsSync(t.worktreePath!)).toBe(true);
    // The work itself stays: the branch is kept, so the diff can still be shown.
    expect((await git(h.repo, ['branch', '--list', clean.branch!])).stdout).toContain(clean.branch!);
    expect((await h.service.taskDiff(clean.id)).patch).toContain('multiply');

    // Logs stay longer, and only those of finished work go.
    const logs = (t: { key: string }) => join(h.artifactRoot, clean.worktreePath!.split('/').at(-3)!, t.key);
    const muchLater = Date.now() + 91 * DAY;
    const second = await h.keep.plan({}, muchLater);
    expect(second.items.filter((i) => i.kind === 'artifacts').map((i) => i.path)).toEqual(
      [clean, dirty, locked, broken].map(logs),
    );
    await h.keep.clean({ token: second.token }, 'me', muchLater);
    expect(existsSync(logs(clean))).toBe(false);
    expect(existsSync(logs(waiting))).toBe(true);
    expect((await h.keep.usage()).artifacts).toBeGreaterThan(0);
  });
});

const stores: Array<[string, () => FactoryStore]> = [
  ['memory', () => new InMemoryFactoryStore()],
  ...(enabled
    ? ([['PostgreSQL', () => privateQueue(new PrismaFactoryStore(prisma))]] as Array<
        [string, () => FactoryStore]
      >)
    : []),
];
describe.each(stores)('approvals and archive: %s', (_n, make) => {
  afterAll(async () => {
    if (enabled) await prisma.$disconnect();
  });

  it('expires an approval nobody decided, without anyone opening it; the task can ask again', async () => {
    const h = await setup(make(), { approvalTtlMs: DAY });
    const t = await h.run('slow decision');
    const [a] = await h.service.listApprovals({ taskId: t.id });
    const mine = async (now: number) =>
      (await h.service.expireApprovals(now)).filter((x) => x.taskId === t.id);
    expect(await mine(Date.now() + DAY / 2)).toEqual([]);
    expect(await mine(Date.now() + DAY + 60_000)).toMatchObject([{ id: a!.id, status: 'expired' }]);
    expect(await mine(Date.now() + DAY + 60_000)).toEqual([]);
    expect((await h.service.getTask(t.id)).state).toBe('BLOCKED');
    await h.service.retryTask(t.id, 'me');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    expect((await h.service.listApprovals({ taskId: t.id, status: 'pending' }))[0]!.id).not.toBe(a!.id);
  });

  it('an archived project takes no new work, keeps its history, and can be taken back', async () => {
    const h = await setup(make());
    const t = await h.run('done before');
    const archived = await h.service.archiveProject(h.projectId, true, 'me');
    expect(archived.archivedAt).toMatch(/^\d{4}-/);
    expect((await h.service.getProject(h.projectId)).archivedAt).toBe(archived.archivedAt);
    await expect(h.service.createTask(multiplyTask(h.projectId), 'me')).rejects.toThrow(/is archived/);
    await expect(
      h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'me'),
    ).rejects.toThrow(/is archived/);
    await expect(h.service.enqueueRun(t.id, 'me')).rejects.toThrow(/is archived/);
    await expect(h.service.retryTask(t.id, 'me')).rejects.toThrow(/is archived/);
    await expect(h.delivery.create(h.projectId, 'me')).rejects.toThrow(/is archived/);
    expect((await h.service.taskDetail(t.id)).reviews).toHaveLength(1);
    expect((await h.service.archiveProject(h.projectId, false, 'me')).archivedAt).toBeNull();
    expect((await h.service.createTask(multiplyTask(h.projectId), 'me')).state).toBe('READY');
  });

  it('a project with running work is not archived', async () => {
    const h = await setup(make());
    await h.service.createSpecification({ projectId: h.projectId, title: 'x', idea: 'y' }, 'me');
    await expect(h.service.archiveProject(h.projectId, true, 'me')).rejects.toThrow(
      /SPEC-001 is still running/,
    );
  });
});
