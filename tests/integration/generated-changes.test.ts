// Changes the factory writes itself: a pipeline (ADR 0023).
import { mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import { InMemoryFactoryStore, type FactoryStore } from '@factory/orchestration';
import { git } from '@factory/workspace-manager';
import { approve, changesRequired, createHarness } from '../support/harness.js';

const enabled = Boolean(process.env.DATABASE_URL);
const prisma = enabled ? new PrismaClient() : (undefined as unknown as PrismaClient);
const stores: Array<[string, () => FactoryStore]> = [
  ['memory', () => new InMemoryFactoryStore()],
  ...(enabled
    ? ([['PostgreSQL', () => new PrismaFactoryStore(prisma)]] as Array<[string, () => FactoryStore]>)
    : []),
];
describe.each(stores)('a pipeline proposed by the factory: %s', (_n, make) => {
  afterAll(async () => {
    if (enabled) await prisma.$disconnect();
  });

  it('is reviewed and approved like any change, although agents may never touch that path', async () => {
    const h = await createHarness({
      store: make(),
      implement: () => ({}),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const t = await h.service.proposePipeline(h.projectId, 'me', { system: 'github-actions' });
    expect(t).toMatchObject({ allowedPaths: ['.github/workflows/ci.yml'], risk: 'high' });
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    expect(h.implementer.requests).toHaveLength(0); // no agent wrote it
    expect(h.reviewer.requests.filter((r) => r.mode === 'review')).toHaveLength(1);
    const [a] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    await h.service.decideApproval(a!.id, 'approve', 'me', null);
    expect((await h.service.mergeNow(t.id, 'me')).state).toBe('COMPLETED');
    expect(readFileSync(join(h.repo, '.github/workflows/ci.yml'), 'utf8')).toContain('node --test');
    await expect(h.service.proposePipeline(h.projectId, 'me', { system: 'github-actions' })).rejects.toThrow(
      /up to date/,
    );
  });

  it('is not written over files that changed since it was generated', async () => {
    const h = await createHarness({
      store: make(),
      implement: () => ({}),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const commit = async (file: string, text: string) => {
      writeFileSync(join(h.repo, file), text);
      await git(h.repo, ['add', '-A']);
      await git(h.repo, ['-c', 'user.name=h', '-c', 'user.email=h@h', 'commit', '-qm', file]);
    };
    const stale = await h.service.proposePipeline(h.projectId, 'me', { system: 'jenkins' });
    await commit('unrelated.txt', 'x'); // other work goes on and does not matter
    const t = await h.service.proposePipeline(h.projectId, 'me', { system: 'jenkins' });
    expect(t.generatedFrom).toEqual([{ path: 'Jenkinsfile', oid: null }]);
    await commit('Jenkinsfile', '// written by hand meanwhile\n');
    for (const id of [stale.id, t.id]) {
      const done = await h.service.runNow(id);
      expect(done.state).toBe('FAILED');
      const { audit } = await h.service.taskDetail(id);
      expect(JSON.stringify(audit)).toContain('Jenkinsfile changed since this was generated');
    }
    const again = await h.service.proposePipeline(h.projectId, 'me', { system: 'jenkins' });
    expect((await h.service.runNow(again.id)).state).toBe('APPROVAL_PENDING');
  });

  it('never writes through a link in the repository', async () => {
    for (const link of ['Jenkinsfile', '.github']) {
      const h = await createHarness({
        store: make(),
        implement: () => ({}),
        review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
      });
      const outside = mkdtempSync(join(tmpdir(), 'outside-'));
      writeFileSync(join(outside, 'target'), 'MINE');
      symlinkSync(link === '.github' ? outside : join(outside, 'target'), join(h.repo, link));
      await git(h.repo, ['add', '-A']);
      await git(h.repo, ['-c', 'user.name=h', '-c', 'user.email=h@h', 'commit', '-qm', 'link']);
      const system = link === '.github' ? 'github-actions' : 'jenkins';
      const t = await h.service.proposePipeline(h.projectId, 'me', { system });
      expect((await h.service.runNow(t.id)).state).toBe('POLICY_VIOLATION');
      expect(readFileSync(join(outside, 'target'), 'utf8')).toBe('MINE');
      expect(readdirSync(outside)).toEqual(['target']);
    }
  });

  it('a blocked generated change goes to a person instead of an agent', async () => {
    const h = await createHarness({
      store: make(),
      implement: () => ({}),
      review: () => ({ structuredOutput: changesRequired('Jenkinsfile') }),
    });
    const t = await h.service.proposePipeline(h.projectId, 'me', { system: 'jenkins' });
    expect((await h.service.runNow(t.id)).state).toBe('FAILED');
    expect(h.implementer.requests.filter((r) => r.mode === 'implement')).toHaveLength(0);
  });
});
