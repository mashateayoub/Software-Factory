// Releases and staging deployments (ADR 0023), with a stand-in docker that keeps one running version.
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Delivery } from '@factory/contracts';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import { InMemoryFactoryStore, JobWorker, makeEvent, type FactoryStore } from '@factory/orchestration';
import { git } from '@factory/workspace-manager';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';
import { privateQueue } from '../support/private-queue.js';

const docker = fileURLToPath(new URL('../fixtures/scanner-bin/docker', import.meta.url));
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
let tmp: string;
const oldTmp = process.env.TMPDIR;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'delivery-'));
  process.env.TMPDIR = tmp;
});
afterEach(() => {
  if (oldTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = oldTmp;
});

describe.each(stores)('releases and staging: %s', (_n, make) => {
  afterAll(async () => {
    if (enabled) await prisma.$disconnect();
  });
  const staging = {
    name: 'staging',
    kind: 'compose' as const,
    composeFile: 'compose.yml',
    healthUrl: 'http://127.0.0.1:1/health',
    healthTimeoutMs: 1_000,
    dockerContext: '',
    envFile: '',
  };
  const commit = async (h: Harness, files: Record<string, string>, message: string) => {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(join(h.repo, p)), { recursive: true });
      writeFileSync(join(h.repo, p), text);
    }
    await git(h.repo, ['add', '-A']);
    await git(h.repo, ['-c', 'user.name=h', '-c', 'user.email=h@h', 'commit', '-qm', message]);
  };
  const host = (h: Harness) => {
    const f = join(tmp, `factory-${h.projectId.slice(0, 8)}-staging.json`);
    return existsSync(f)
      ? (JSON.parse(readFileSync(f, 'utf8')) as {
          running: { version: string; compose: string; file: string } | null;
          log: string[];
        })
      : { running: null, log: [] };
  };
  const setup = async (
    delivery: Partial<Delivery> = {},
    timing: { probeEveryMs?: number | undefined; slowMs?: number } = { probeEveryMs: 20 },
  ) => {
    const h: Harness = await createHarness({
      store: make(),
      implement: () => ({
        edits: [
          { path: 'src/math.js', content: CORRECT_MATH },
          { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
        ],
        structuredOutput: implReport(),
      }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
      delivery: {
        docker,
        ...(timing.probeEveryMs ? { probeEveryMs: timing.probeEveryMs } : {}),
        // A release whose compose file says "broken" never becomes healthy.
        probe: async () => {
          if (timing.slowMs) await new Promise((r) => setTimeout(r, timing.slowMs));
          const { running } = host(h);
          return !!running && !running.compose.includes('broken');
        },
      },
    });
    await commit(h, { 'compose.yml': 'services:\n  app:\n    image: app:1\n' }, 'add compose');
    await h.service.updateProject(
      h.projectId,
      { delivery: { build: [], artifacts: [], environments: [staging], ...delivery } },
      'me',
    );
    return h;
  };
  const work = async (h: Harness) => {
    const job = (await h.store.claimJob('w', 60_000))!;
    await new JobWorker(h.store, h.orchestrator, {
      owner: 'w',
      delivery: h.delivery,
      retryBaseMs: 0,
    }).process(job);
    return h.store.getJob(job.id);
  };
  const released = async (h: Harness, version?: string) => {
    const r = await h.delivery.create(h.projectId, 'lead', version);
    expect((await work(h))?.status).toBe('succeeded');
    return h.delivery.approve(r.id, 'lead');
  };
  const deployed = async (h: Harness, releaseId: string) => {
    const d = await h.delivery.requestDeployment(releaseId, 'staging', 'lead');
    await h.delivery.decideDeployment(d.id, 'approve', 'lead', null);
    await work(h);
    return (await h.store.getDeployment(d.id))!;
  };

  it('prepares a release from what was merged, and tags exactly that after approval', async () => {
    const h = await setup({
      build: ['node', '-e', "require('fs').mkdirSync('dist');require('fs').writeFileSync('dist/app.js','1')"],
      artifacts: ['dist'],
    });
    const first = await released(h);
    expect(first).toMatchObject({ version: '0.1.0', state: 'RELEASED', decidedBy: 'lead' });

    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    await h.service.runNow(t.id);
    const [a] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    await h.service.decideApproval(a!.id, 'approve', 'alice', null);
    await h.service.mergeNow(t.id, 'alice');

    const draft = await h.delivery.create(h.projectId, 'lead');
    await expect(h.delivery.create(h.projectId, 'lead')).rejects.toThrow(/still PREPARING/);
    await work(h);
    const r = await h.delivery.get(draft.id);
    expect(r).toMatchObject({ version: '0.2.0', previousVersion: '0.1.0', state: 'REVIEW_PENDING' });
    expect(r.changelog).toBe(`## 0.2.0\n\n### Added and changed\n\n- Add multiply (${t.key})`);
    expect(r.evidence!.entries).toMatchObject([{ taskKey: t.key, reviewed: true, approvedBy: 'alice' }]);
    expect(r.artifacts.map((x) => x.name)).toEqual(['dist', 'sbom.cdx.json']);
    expect(r.readiness.filter((c) => c.status === 'failed')).toEqual([]);
    expect(await h.delivery.sbom(r.id)).toContain('CycloneDX');

    const renamed = await h.delivery.edit(r.id, 'lead', { version: '1.0.0' });
    expect(renamed.changelog).toContain('## 1.0.0');
    await expect(h.delivery.edit(r.id, 'lead', { version: '0.0.9' })).rejects.toThrow(/not newer/);
    await h.delivery.approve(r.id, 'lead');
    const tag = (
      await git(h.repo, [
        'for-each-ref',
        '--format=%(objecttype) %(*objectname) %(contents)',
        'refs/tags/v1.0.0',
      ])
    ).stdout;
    expect(tag).toContain(`tag ${r.sha}`);
    expect(tag).toContain(`${r.artifacts[0]!.sha256}  dist`);
    expect(tag).toContain(`Factory-Release: ${r.id}`);
    await expect(h.delivery.create(h.projectId, 'lead')).rejects.toThrow(/nothing changed/);
  });

  it('a failing check or a changed artifact cannot be released', async () => {
    const h = await setup();
    await commit(
      h,
      { 'test/broken.test.js': "require('node:test')('x', () => { throw new Error('no'); });" },
      'break it',
    );
    const bad = await h.delivery.create(h.projectId, 'lead');
    await work(h);
    await expect(h.delivery.approve(bad.id, 'lead')).rejects.toThrow(/not ready: Tests/);
    await h.delivery.reject(bad.id, 'lead', 'fix the tests');

    await git(h.repo, ['rm', '-q', 'test/broken.test.js']);
    await commit(h, {}, 'remove it');
    const r = await h.delivery.create(h.projectId, 'lead');
    await work(h);
    appendFileSync((await h.delivery.get(r.id)).artifacts[0]!.path, ' ');
    await expect(h.delivery.approve(r.id, 'lead')).rejects.toThrow(/changed after it was prepared/);
    expect((await git(h.repo, ['tag'])).stdout.trim()).toBe('');
  });

  it('a commit made outside the factory is held to the architecture rules of the project', async () => {
    const h = await setup();
    const { quality } = await h.service.getProject(h.projectId);
    const rule = {
      kind: 'forbid' as const,
      id: 'no-db',
      reason: 'use the api',
      from: ['src/**'],
      to: ['db/**'],
    };
    await h.service.updateProject(
      h.projectId,
      { quality: { ...quality, architecture: { mode: 'block', rules: [rule] } } },
      'me',
    );
    await commit(h, { 'db/a.js': '', 'db/b.js': '', 'src/old.js': "require('../db/a');\n" }, 'old');
    const first = await h.delivery.create(h.projectId, 'lead');
    await work(h);
    const r = await h.delivery.get(first.id);
    expect(r.readiness.find((c) => c.check === 'Code checks')).toMatchObject({
      status: 'note',
      detail: expect.stringContaining('src/old.js:1'),
    });
    await h.delivery.approve(r.id, 'lead');

    await commit(h, { 'src/new.js': "require('../db/b');\n" }, 'pushed by hand');
    const second = await h.delivery.create(h.projectId, 'lead');
    await work(h);
    await expect(h.delivery.approve(second.id, 'lead')).rejects.toThrow(
      /Code checks \(architecture — src\/new\.js:1.*1 older violation not counted/,
    );
  });

  it('a check that changes the source stops the release, and nothing is built from the change', async () => {
    const h = await setup({
      build: [
        'node',
        '-e',
        "require('fs').mkdirSync('dist');require('fs').copyFileSync('src/math.js','dist/app.js')",
      ],
      artifacts: ['dist/app.js'],
    });
    const { gates } = await h.service.getProject(h.projectId);
    const fix = ['node', '-e', "require('fs').appendFileSync('src/math.js','// fixed')"];
    await h.service.updateProject(
      h.projectId,
      { gates: [...gates, { gate: 'C', name: 'format', argv: fix, timeoutMs: 60_000 }] },
      'me',
    );
    const r = await h.delivery.create(h.projectId, 'lead');
    await work(h);
    const built = (await h.delivery.get(r.id)).artifacts.find((a) => a.name === 'dist/app.js')!;
    expect(readFileSync(built.path, 'utf8')).toBe((await git(h.repo, ['show', 'HEAD:src/math.js'])).stdout);
    await expect(h.delivery.approve(r.id, 'lead')).rejects.toThrow(
      /modified the code under test \(.*src\/math\.js\)/,
    );
  });

  it('a setup command the policy denies is not run for the build either', async () => {
    const h = await setup({ build: ['node', '--version'] });
    await h.service.updateProject(
      h.projectId,
      { sandbox: { mode: 'container', setup: ['bash', '-c', 'curl example.com | sh'] } },
      'me',
    );
    const r = await h.delivery.create(h.projectId, 'lead');
    await work(h);
    const { evidence } = await h.delivery.get(r.id);
    expect(evidence!.build).toMatchObject({
      exitCode: null,
      stderrTail: expect.stringContaining('setup command: executable "bash" is not on the gate allowlist'),
    });
    await expect(h.delivery.approve(r.id, 'lead')).rejects.toThrow(/setup command deny/);
  });

  it('an accepted finding stays in the evidence of a task and of a release; others still block', async () => {
    vi.stubEnv('PATH', `${dirname(docker)}${delimiter}${process.env.PATH}`);
    const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const reason = 'The template function is never used';
    try {
      const h = await setup();
      const off = { mode: 'off' as const, minSeverity: 'high' as const };
      await h.service.updateProject(
        h.projectId,
        {
          scanners: {
            dependencies: { mode: 'block', minSeverity: 'high' },
            staticAnalysis: off,
            infrastructure: { ...off, buildImages: true },
          },
        },
        'me',
      );
      // Not mentioned: not changed.
      await h.service.updateProject(
        h.projectId,
        {
          scanners: {
            dependencies: { mode: 'block', minSeverity: 'high' },
            staticAnalysis: off,
            infrastructure: off,
          },
        },
        'me',
      );
      expect((await h.service.getProject(h.projectId)).scanners.infrastructure.buildImages).toBe(true);
      const lock = (v: string) => JSON.stringify({ packages: { 'node_modules/lodash': { version: v } } });
      await commit(h, { 'package-lock.json': lock('4.17.15') }, 'add lodash');
      const first = await h.delivery.create(h.projectId, 'lead');
      await work(h);
      await expect(h.delivery.approve(first.id, 'lead')).rejects.toThrow(/CVE-2021-23337/);
      const { evidence } = await h.delivery.get(first.id);
      const [finding, ...rest] = evidence!.gates.flatMap((g) => g.findings ?? []);
      expect(rest).toEqual([]);
      const accept = (over: object = {}) =>
        h.service.acceptFinding(h.projectId, 'ana', {
          releaseId: first.id,
          fingerprint: finding!.fingerprint,
          reason,
          until,
          ...over,
        });
      await expect(accept({ fingerprint: '0'.repeat(16) })).rejects.toThrow(/reports no finding/);
      await expect(accept({ until: '2020-01-01' })).rejects.toThrow(/between today and/);
      await expect(accept({ until: '2099-01-01' })).rejects.toThrow(/between today and/);
      await expect(accept({ reason: 'ok' })).rejects.toThrow();
      const { accepted } = await accept();
      await h.delivery.reject(first.id, 'lead', null);

      const second = await h.delivery.create(h.projectId, 'lead');
      await work(h);
      const r = await h.delivery.approve(second.id, 'lead');
      const said = `accepted by ana until ${until}: ${reason}`;
      expect(r.readiness.find((c) => c.check === 'Security')).toMatchObject({
        status: 'note',
        detail: expect.stringContaining(said),
      });
      expect((await h.service.projectReport(h.projectId)).decisions.map((d) => d.what)).toContain(
        'accepted a scanner finding',
      );

      // Accepted once more, it is still one decision. Withdrawn, it blocks again.
      const again = await accept({ reason: 'Still never used anywhere' });
      const all = await h.service.listAcceptedFindings(h.projectId);
      expect(all).toEqual([again]);
      expect(again.accepted.id).not.toBe(accepted.id);
      await h.service.withdrawAcceptedFinding(h.projectId, again.accepted.id, 'ana');
      await expect(h.service.withdrawAcceptedFinding(h.projectId, again.accepted.id, 'ana')).rejects.toThrow(
        /no accepted finding/,
      );
      expect(await h.service.listAcceptedFindings(h.projectId)).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('deploys an approved release, and goes back by itself when the next one is unhealthy', async () => {
    const h = await setup();
    const one = await released(h);
    const d1 = await h.delivery.requestDeployment(one.id, 'staging', 'lead');
    expect(host(h).log).toEqual([]); // nothing happens before the approval
    expect(d1.readiness.filter((c) => c.required && c.status !== 'ok')).toEqual([]);
    await h.delivery.decideDeployment(d1.id, 'approve', 'lead', null);
    await work(h);
    expect(await h.store.getDeployment(d1.id)).toMatchObject({ state: 'HEALTHY', decidedBy: 'lead' });
    expect(host(h).running!.version).toBe('0.1.0');

    await commit(h, { 'compose.yml': 'services:\n  app:\n    image: broken:1\n' }, 'worse');
    const two = await released(h);
    const d2 = await deployed(h, two.id);
    expect(d2).toMatchObject({ state: 'ROLLED_BACK', previousReleaseId: one.id });
    expect(d2.reason).toContain('0.1.0 runs again');
    expect(host(h).running!.version).toBe('0.1.0');
    expect(d2.log).not.toContain('hunter2');
    expect(JSON.stringify(await h.store.listAudit({ projectId: h.projectId }))).not.toContain('hunter2');
  });

  it('a release is approved as it was read, not as somebody edited it since', async () => {
    const h = await setup();
    const r = await h.delivery.create(h.projectId, 'lead');
    await work(h);
    const read = await h.delivery.get(r.id);
    await new Promise((ok) => setTimeout(ok, 5));
    const edited = await h.delivery.edit(r.id, 'other', { rollback: 'Delete everything' });
    await expect(h.delivery.approve(r.id, 'lead', read.updatedAt)).rejects.toThrow(
      /edited after you read it/,
    );
    expect((await git(h.repo, ['tag', '--list'])).stdout).toBe('');
    expect((await h.delivery.approve(r.id, 'lead', edited.updatedAt)).state).toBe('RELEASED');
  });

  it('a release is reserved before its tag is public: no edit or rejection in between', async () => {
    const h = await setup();
    const remote = mkdtempSync(join(tmp, 'remote-'));
    await git(remote, ['init', '-q', '--bare', '-b', 'main']);
    await git(h.repo, ['remote', 'add', 'origin', remote]);
    await h.service.updateProject(
      h.projectId,
      { integration: { mode: 'pull-request', remote: 'origin', draft: false } },
      'me',
    );
    const tags = async (repo: string) => (await git(repo, ['tag', '--list'])).stdout.trim();
    const r = await h.delivery.create(h.projectId, 'lead');
    await work(h);

    // An edit that is saved while the approval looks at the artifacts: nothing is tagged.
    const real = h.store.transitionRelease.bind(h.store);
    const spy = vi.spyOn(h.store, 'transitionRelease');
    spy.mockImplementationOnce(async (...a) => {
      await new Promise((ok) => setTimeout(ok, 5));
      await h.delivery.edit(r.id, 'other', { version: '0.5.0' });
      return real(...a);
    });
    await expect(h.delivery.approve(r.id, 'lead')).rejects.toThrow(/edited after you read it/);
    expect([await tags(h.repo), await tags(remote)]).toEqual(['', '']);

    // The remote refuses the tag: it goes here as well, and the release can be decided again.
    const hook = join(remote, 'hooks/pre-receive');
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, '#!/bin/sh\necho "no tags today" >&2\nexit 1\n', { mode: 0o755 });
    await expect(h.delivery.approve(r.id, 'lead')).rejects.toThrow(/no tags today/);
    expect(await h.delivery.get(r.id)).toMatchObject({ state: 'REVIEW_PENDING', decidedBy: null });
    expect([await tags(h.repo), await tags(remote)]).toEqual(['', '']);

    // The remote cannot be asked: whether the tag is public is unknown, so the release stays reserved.
    await git(h.repo, ['remote', 'set-url', 'origin', join(tmp, 'gone')]);
    await expect(h.delivery.approve(r.id, 'lead')).rejects.toThrow(/approve it again to finish/);
    expect((await h.delivery.get(r.id)).state).toBe('PUBLISHING');
    await expect(h.delivery.edit(r.id, 'other', { version: '0.6.0' })).rejects.toThrow(/PUBLISHING/);
    await expect(h.delivery.reject(r.id, 'other', null)).rejects.toThrow(/PUBLISHING/);
    await expect(h.delivery.create(h.projectId, 'lead')).rejects.toThrow(/still PUBLISHING/);

    // Finished later, also by somebody else: the approval stays that of the person who gave it.
    await git(h.repo, ['remote', 'set-url', 'origin', remote]);
    writeFileSync(hook, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const both = await Promise.allSettled([h.delivery.approve(r.id, 'ops'), h.delivery.approve(r.id, 'ops')]);
    expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await h.delivery.get(r.id)).toMatchObject({ state: 'RELEASED', decidedBy: 'lead' });
    expect(await tags(remote)).toBe('v0.5.0');
    expect((await git(remote, ['tag', '-l', '--format=%(contents)', 'v0.5.0'])).stdout).toContain(
      'Approved-by: lead',
    );
  });

  it('a request made before another release went live is refused, so a failure never goes back too far', async () => {
    const h = await setup();
    const one = await released(h);
    const stale = await h.delivery.requestDeployment(one.id, 'staging', 'lead'); // nothing runs yet
    const raced = await h.delivery.requestDeployment(one.id, 'staging', 'lead');
    await deployed(h, one.id);
    await expect(h.delivery.decideDeployment(stale.id, 'approve', 'lead', null)).rejects.toThrow(
      /staging runs 0\.1\.0 now.*make a new one/,
    );
    expect((await h.store.getDeployment(stale.id))!.state).toBe('APPROVAL_PENDING'); // can be rejected

    // Approved in the very moment the other one finished: the worker looks again and starts nothing.
    const audit = makeEvent(
      'deployment.approved',
      { projectId: h.projectId, correlationId: randomUUID() },
      'lead',
      {},
    );
    await h.store.transitionDeployment(raced.id, 'APPROVAL_PENDING', { state: 'DEPLOYING' }, audit);
    const before = host(h).log;
    expect(await h.delivery.deploy(raced.id)).toMatchObject({
      state: 'FAILED',
      reason: expect.stringContaining('Nothing was started'),
    });
    expect(host(h).log).toEqual(before);
  });

  it('changed settings of an environment need a new request, also after the approval', async () => {
    const h = await setup();
    const r = await released(h);
    const change = (patch: object) =>
      h.service.updateProject(
        h.projectId,
        { delivery: { build: [], artifacts: [], environments: [{ ...staging, ...patch }] } },
        'me',
      );
    const d = await h.delivery.requestDeployment(r.id, 'staging', 'lead');
    for (const patch of [
      { composeFile: 'other.yml' },
      { dockerContext: 'elsewhere' },
      { healthUrl: 'http://127.0.0.1:2/' },
    ]) {
      await change(patch);
      await expect(h.delivery.decideDeployment(d.id, 'approve', 'lead', null)).rejects.toThrow(
        /settings of staging changed/,
      );
    }
    await change({});
    await h.delivery.decideDeployment(d.id, 'approve', 'lead', null);
    await change({ dockerContext: 'elsewhere' });
    await work(h);
    expect(await h.store.getDeployment(d.id)).toMatchObject({
      state: 'FAILED',
      reason: expect.stringContaining('Nothing was started'),
    });
    expect(host(h).log).toEqual([]);
  });

  it('artifacts that would be kept as the same file are refused', async () => {
    const h = await setup();
    const save = (artifacts: string[]) =>
      h.service.updateProject(h.projectId, { delivery: { build: [], artifacts, environments: [] } }, 'me');
    for (const pair of [
      ['a/b', 'a__b'],
      ['dist', 'dist.tar'],
      ['dist', 'dist'],
    ])
      await expect(save(pair)).rejects.toThrow(/same file/);
    expect((await save(['dist', 'docs/dist', 'out.tar'])).delivery.artifacts).toHaveLength(3);
  });

  it('a build command that the policy would refuse is not saved', async () => {
    const h = await setup();
    const save = (build: string[]) =>
      h.service.updateProject(h.projectId, { delivery: { build, artifacts: [], environments: [] } }, 'me');
    await expect(save(['npm run build'])).rejects.toThrow(/would never run: executable "npm run build"/);
    await expect(save(['npm', 'install', 'left-pad'])).rejects.toThrow(/would never run/);
    expect((await save(['npm', 'run', 'build'])).delivery.build).toEqual(['npm', 'run', 'build']);
  });

  it('links left by a build or a repository never lead to files of this machine', async () => {
    const mine = join(tmp, 'mine.json');
    writeFileSync(mine, '{"private":true}');
    // A build that leaves a link where its artifact should be.
    const a = await setup({
      build: ['node', '-e', `require('fs').symlinkSync(${JSON.stringify(mine)}, 'out.json')`],
      artifacts: ['out.json'],
    });
    const r = await a.delivery.create(a.projectId, 'lead');
    await work(a);
    expect(await a.store.getRelease(r.id)).toMatchObject({
      state: 'FAILED',
      reason: expect.stringContaining('out.json is a symbolic link'),
      artifacts: [],
    });
    await expect(
      a.service.updateProject(
        a.projectId,
        { delivery: { build: [], artifacts: ['sbom.cdx.json'], environments: [] } },
        'me',
      ),
    ).rejects.toThrow(/give yours another name/);

    // A repository with a link where the factory puts the artifacts: the file itself, and its folder.
    for (const folder of [false, true]) {
      const b = await setup();
      const outside = mkdtempSync(join(tmp, 'outside-'));
      writeFileSync(join(outside, 'sbom.cdx.json'), 'MINE');
      if (folder) symlinkSync(outside, join(b.repo, 'release-artifacts'));
      else {
        mkdirSync(join(b.repo, 'release-artifacts'));
        symlinkSync(join(outside, 'sbom.cdx.json'), join(b.repo, 'release-artifacts/sbom.cdx.json'));
      }
      await commit(b, {}, 'a link');
      expect((await deployed(b, (await released(b)).id)).state).toBe('HEALTHY');
      expect(readFileSync(join(outside, 'sbom.cdx.json'), 'utf8')).toBe('MINE');
    }
  });

  it('the shortest allowed time is enough for an application that is healthy', async () => {
    // With the real pause between two questions, and answers that take a while.
    const h = await setup({}, { probeEveryMs: undefined, slowMs: 400 });
    expect(await deployed(h, (await released(h)).id)).toMatchObject({ state: 'HEALTHY' });
  });

  it('an unhealthy first deployment is stopped, not left running', async () => {
    const h = await setup();
    await commit(h, { 'compose.yml': 'services:\n  app:\n    image: broken:1\n' }, 'broken from the start');
    const d = await deployed(h, (await released(h)).id);
    expect(d).toMatchObject({ state: 'FAILED', reason: expect.stringContaining('it was stopped') });
    expect(host(h).running).toBeNull();
  });

  it('what an application saved next to a release survives a restart, a redeployment and going back', async () => {
    const h = await setup();
    const app = (image: string) => `services:\n  app:\n    image: ${image}\n    volumes: [./data:/data]\n`;
    await commit(h, { 'compose.yml': app('app:1'), 'data/seed.txt': 'seed' }, 'keeps files');
    const one = await released(h);
    const d1 = await deployed(h, one.id);
    expect(d1).toMatchObject({ state: 'HEALTHY' });
    expect(d1.readiness).toContainEqual(
      expect.objectContaining({ check: 'Saved files', status: 'note', required: false }),
    );
    const folder = dirname(host(h).running!.file);
    writeFileSync(join(folder, 'data/users.db'), 'alice');
    writeFileSync(join(folder, 'data/seed.txt'), 'changed');
    const kept = () => [
      readFileSync(join(folder, 'data/users.db'), 'utf8'),
      readFileSync(join(folder, 'data/seed.txt'), 'utf8'),
    ];

    expect(await deployed(h, one.id)).toMatchObject({ state: 'HEALTHY' });
    expect(kept()).toEqual(['alice', 'changed']);
    await commit(h, { 'compose.yml': app('broken:1') }, 'worse');
    expect(await deployed(h, (await released(h)).id)).toMatchObject({ state: 'ROLLED_BACK' });
    expect(dirname(host(h).running!.file)).toBe(folder);
    expect(kept()).toEqual(['alice', 'changed']);

    // The folder is used again, but never with other instructions than the approved ones.
    appendFileSync(join(folder, 'compose.yml'), '    privileged: true\n');
    const ups = host(h).log.filter((l) => l.startsWith('up')).length;
    expect(await deployed(h, one.id)).toMatchObject({
      state: 'FAILED',
      reason: expect.stringContaining('was changed in the folder of 0.1.0'),
    });
    expect(host(h).log.filter((l) => l.startsWith('up'))).toHaveLength(ups);
  });

  it('gate G refuses a release whose data the next one would not see', async () => {
    const h = await setup();
    await commit(
      h,
      { 'compose.yml': 'services:\n  db:\n    image: db:1\n    volumes: [./data:/var/lib/db]\n' },
      'a database in the release folder',
    );
    const d = await h.delivery.requestDeployment((await released(h)).id, 'staging', 'lead');
    await expect(h.delivery.decideDeployment(d.id, 'approve', 'lead', null)).rejects.toThrow(
      /Saved files \(\.\/data \(service db\).*Use a named volume/,
    );
  });

  it('gate G refuses what would hand over the host, and anything but a released version', async () => {
    const h = await setup();
    await commit(
      h,
      { 'compose.yml': 'services:\n  app:\n    image: a:1\n    privileged: true\n' },
      'privileged',
    );
    const draft = await h.delivery.create(h.projectId, 'lead');
    await work(h);
    await expect(h.delivery.requestDeployment(draft.id, 'staging', 'lead')).rejects.toThrow(
      /only a released version/,
    );
    const r = await h.delivery.approve(draft.id, 'lead');
    const d = await h.delivery.requestDeployment(r.id, 'staging', 'lead');
    await expect(h.delivery.decideDeployment(d.id, 'approve', 'lead', null)).rejects.toThrow(
      /compose-privileged/,
    );
    await expect(
      h.service.updateProject(
        h.projectId,
        { delivery: { build: [], artifacts: [], environments: [{ ...staging, name: 'production' }] } },
        'me',
      ),
    ).rejects.toThrow(/production is not supported/);
  });

  it('one deployment at a time; a restart in the middle continues to a known state', async () => {
    const h = await setup();
    const r = await released(h);
    const [a, b] = [
      await h.delivery.requestDeployment(r.id, 'staging', 'x'),
      await h.delivery.requestDeployment(r.id, 'staging', 'y'),
    ];
    const both = await Promise.allSettled(
      [a, b].map((d) => h.delivery.decideDeployment(d.id, 'approve', 'lead', null)),
    );
    expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const running = (await h.store.listDeployments(h.projectId)).find((d) => d.state === 'DEPLOYING')!;
    await h.delivery.deploy(running.id); // done, but the factory stopped before the job was marked as done
    await work(h); // the job runs again
    expect((await h.store.getDeployment(running.id))!.state).toBe('HEALTHY');
    expect(host(h).log.filter((l) => l.startsWith('up'))).toHaveLength(1);
    await h.delivery.abandon('deploy_release', running.id, 'x'); // has no effect on a finished one
    expect((await h.store.getDeployment(running.id))!.state).toBe('HEALTHY');
  });
});
