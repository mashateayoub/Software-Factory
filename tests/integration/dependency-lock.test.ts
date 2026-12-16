// Agents have no network, so the factory writes package-lock.json for a dependency a change declares (#82).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runProcess } from '@factory/provider-sdk';
import { git } from '@factory/workspace-manager';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  changesRequired,
  createHarness,
  implReport,
  multiplyTask,
} from '../support/harness.js';

const dockerOk =
  (await runProcess(['docker', 'info', '--format', '{{.ServerVersion}}'], { timeoutMs: 15_000 })).exitCode ===
  0;
if (!dockerOk && process.env.FACTORY_REQUIRE_SANDBOX_TESTS === '1')
  throw new Error('FACTORY_REQUIRE_SANDBOX_TESTS=1 but Docker is unavailable: the sandbox tests cannot run');

const manifest = (deps: Record<string, string> = {}) =>
  `${JSON.stringify({ name: 'tiny', type: 'module', private: true, scripts: { test: 'node --test' }, dependencies: deps }, null, 2)}\n`;
const LOCK = `${JSON.stringify(
  { name: 'tiny', lockfileVersion: 3, requires: true, packages: { '': { name: 'tiny', dependencies: {} } } },
  null,
  2,
)}\n`;

const harness = (dependency: Record<string, string>) =>
  createHarness({
    sandbox: { mode: 'container', setup: ['npm', 'ci'] },
    config: { maxRepairCycles: 0 },
    implement: () => ({
      edits: [
        { path: 'package.json', content: manifest(dependency) },
        { path: 'src/math.js', content: CORRECT_MATH },
        { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
      ],
      structuredOutput: implReport(),
    }),
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
  });

const withLockfile = async (repo: string) => {
  writeFileSync(join(repo, 'package.json'), manifest());
  writeFileSync(join(repo, 'package-lock.json'), LOCK);
  await git(repo, ['add', '-A']);
  await git(repo, [
    '-c',
    'user.name=human',
    '-c',
    'user.email=h@example.com',
    'commit',
    '-q',
    '-m',
    'lockfile',
  ]);
};

describe.skipIf(!dockerOk)('a change that declares a new dependency', () => {
  it('gets its lockfile from the factory in the same commit, and npm ci in the gates accepts it', async () => {
    const h = await harness({ ms: '2.1.3' });
    await withLockfile(h.repo);
    const task = await h.service.createTask(
      multiplyTask(h.projectId, { allowedPaths: ['src/**', 'test/**', 'package.json'] }),
      'test',
    );
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    const detail = await h.service.taskDetail(task.id);
    const lock = JSON.parse((await git(h.repo, ['show', `${detail.task.branch}:package-lock.json`])).stdout);
    expect(lock.packages['node_modules/ms']).toMatchObject({ version: '2.1.3' });
    // One commit on top of the baseline: what was tested and reviewed includes the lockfile.
    const log = (await git(h.repo, ['log', '--format=%s', `main..${detail.task.branch}`])).stdout
      .trim()
      .split('\n');
    expect(log).toHaveLength(1);
    expect(detail.audit.find((e) => e.type === 'dependencies.locked')?.payload).toMatchObject({
      changed: true,
    });
    expect(detail.gates.find((g) => g.result.gate === 'D')!.result).toMatchObject({ status: 'PASSED' });
  });

  it('that npm cannot resolve keeps the old lockfile, and the gates show why', async () => {
    const h = await harness({ 'no-such-package-factory-82-x9': '1.0.0' });
    await withLockfile(h.repo);
    const task = await h.service.createTask(
      multiplyTask(h.projectId, { allowedPaths: ['src/**', 'test/**', 'package.json'] }),
      'test',
    );
    expect((await h.service.runNow(task.id)).state).not.toBe('APPROVAL_PENDING');
    const detail = await h.service.taskDetail(task.id);
    const event = detail.audit.find((e) => e.type === 'dependencies.locked')!;
    expect(event.payload).toMatchObject({ changed: false });
    expect(String(event.payload.error)).toMatch(/npm could not resolve/);
    expect((await git(h.repo, ['show', `${detail.task.branch}:package-lock.json`])).stdout).toBe(LOCK);
  });

  it('keeps the dependency through a repair, and an agent cannot write the lockfile itself', async () => {
    const tampered = LOCK.replace('"requires": true', '"requires": true, "tampered": true');
    const h = await createHarness({
      sandbox: { mode: 'container', setup: ['npm', 'ci'] },
      config: { maxRepairCycles: 1 },
      implement: (_req, i) => ({
        edits:
          i === 0
            ? [
                { path: 'package.json', content: manifest({ ms: '2.1.3' }) },
                { path: 'package-lock.json', content: tampered },
                { path: 'src/math.js', content: CORRECT_MATH },
                { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
              ]
            : [{ path: 'src/math.js', content: CORRECT_MATH }],
        structuredOutput: implReport(),
      }),
      review: (req, i) => ({
        structuredOutput: i === 0 ? changesRequired() : approve(req.acceptanceCriteria),
      }),
    });
    await withLockfile(h.repo);
    const task = await h.service.createTask(
      multiplyTask(h.projectId, { allowedPaths: ['src/**', 'test/**', 'package.json'] }),
      'test',
    );
    const done = await h.service.runNow(task.id);
    expect(done).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 1 });
    const detail = await h.service.taskDetail(task.id);
    const text = (await git(h.repo, ['show', `${detail.task.branch}:package-lock.json`])).stdout;
    expect(text).not.toContain('tampered');
    expect(JSON.parse(text).packages['node_modules/ms']).toMatchObject({ version: '2.1.3' });
    expect(detail.audit.some((e) => e.type === 'policy.violation')).toBe(false);
  });
});
