import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EvaluationService, listFiles, loadDataset } from '@factory/evaluation';
import {
  EventBus,
  FactoryService,
  InMemoryFactoryStore,
  makeEvent,
  replayTask,
} from '@factory/orchestration';
import { runProcess } from '@factory/provider-sdk';
import { createEvaluation, request } from '../support/evaluation.js';

const OLD_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { double } from '../src/double.js';
test('doubles zero', () => assert.equal(double(0), 0));
`;

const COMMAND = { gate: 'D', name: 'tests', argv: ['node', '--test'], timeoutMs: 60_000 };

async function finishedTask(
  change: Record<string, string>,
  opts: {
    gate?: Record<string, unknown>;
    gates?: Record<string, unknown>[];
    chmod?: string[];
    files?: Record<string, string>;
    executables?: Record<string, string>;
  } = {},
) {
  const repo = mkdtempSync(join(tmpdir(), 'replay-repo-'));
  const git = async (...args: string[]) => {
    const r = await runProcess(['git', ...args], { cwd: repo, timeoutMs: 30_000 });
    expect(r.exitCode, r.stderr).toBe(0);
    return r.stdout.trim();
  };
  const commit = async (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
    await git('add', '-A');
    for (const path of Object.keys(opts.executables ?? {})) await git('update-index', '--chmod=+x', path);
    await git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'c');
    return git('rev-parse', 'HEAD');
  };
  await git('init', '-q', '-b', 'main');
  const base = await commit({
    'package.json': '{"type":"module"}\n',
    'src/double.js': 'export const double = (n) => n;\n',
    'test/double.test.js': OLD_TEST,
    ...opts.files,
    ...opts.executables,
  });
  for (const path of opts.chmod ?? []) chmodSync(join(repo, path), 0o755);
  const head = await commit(change);

  const store = new InMemoryFactoryStore();
  const service = new FactoryService(store, undefined as never, undefined as never, new EventBus());
  const project = await service.createProject(
    {
      name: 'doubles',
      repositoryPath: repo,
      gates: opts.gates ?? [opts.gate ?? COMMAND],
    },
    'owner',
  );
  const task = await service.createTask(
    {
      projectId: project.id,
      key: 'TASK-001',
      kind: 'fix',
      title: 'Double really doubles',
      objective: 'double(n) returns twice n',
      acceptanceCriteria: ['double(2) is 4'],
      allowedPaths: ['src/**', 'test/**', 'scripts/**'],
    },
    'owner',
  );
  const audit = makeEvent(
    'task.transitioned',
    { projectId: project.id, taskId: task.id, correlationId: task.id },
    'factory',
    {},
  );
  await store.transitionTask(task.id, task.state, 'COMPLETED', audit, { baselineSha: base });
  await store.appendAudit(
    makeEvent(
      'merge.completed',
      { projectId: project.id, taskId: task.id, correlationId: task.id },
      'factory',
      { approvedSha: head },
    ),
  );
  const replayDir = mkdtempSync(join(tmpdir(), 'replay-sets-'));
  const deps = { store, replayDir, check: { sandbox: 'host' as const } };
  return { ...deps, store, task, deps };
}

const FIXED = 'export const double = (n) => 2 * n;\n';
const NEW_TEST = `${OLD_TEST}test('doubles two', () => assert.equal(double(2), 4));\n`;

describe('replaying a past task', () => {
  it('makes a private dev case whose hidden checks are the tests of the accepted change', async () => {
    const x = await finishedTask({ 'src/double.js': FIXED, 'test/double.test.js': NEW_TEST });
    const made = await replayTask(x.deps, x.task.id);
    const dataset = await loadDataset(x.replayDir, made.dataset, made.version);
    expect(dataset.manifest).not.toBeNull();
    const [c] = dataset.cases;
    expect(c!.definition).toMatchObject({
      split: 'dev',
      category: 'bug-fix',
      origin: { licence: 'private' },
    });
    // The agent starts from the baseline, with the tests as they were then.
    expect(readFileSync(join(c!.dir, 'repo', 'test', 'double.test.js'), 'utf8')).toBe(OLD_TEST);
    expect(await listFiles(join(c!.dir, 'hidden'))).toEqual(['test/double.test.js']);
    expect(readFileSync(join(c!.dir, 'solution', 'src', 'double.js'), 'utf8')).toBe(FIXED);
    // Asking again gives the same dataset.
    expect(await replayTask(x.deps, x.task.id)).toEqual(made);

    const service = new EvaluationService({
      datasetsDir: mkdtempSync(join(tmpdir(), 'none-')),
      replayDir: x.replayDir,
      scratchDir: tmpdir(),
    });
    expect((await service.datasets()).map((d) => d.name)).toEqual([made.dataset]);
    // A run can use it like any other dataset, and it is out of bounds for the agents.
    const e = createEvaluation({ replayDir: x.replayDir });
    expect(await e.runner.estimate(request({ dataset: made.dataset, version: made.version }))).toMatchObject({
      attempts: 1,
    });
  }, 120_000);

  it('keeps what the tests need: an executable helper, and the report that says what failed', async () => {
    // The wrapper always exits 0, so only its report tells a failing test.
    const x = await finishedTask(
      { 'src/double.js': FIXED, 'test/double.test.js': NEW_TEST },
      {
        files: { 'package.json': '{"type":"module","scripts":{"test":"./scripts/test.sh"}}\n' },
        executables: {
          'scripts/test.sh':
            '#!/bin/sh\nnode --test --test-reporter=junit --test-reporter-destination=report.xml\nexit 0\n',
        },
        gate: { ...COMMAND, argv: ['npm', 'test'], report: { format: 'junit', path: 'report.xml' } },
      },
    );
    await expect(replayTask(x.deps, x.task.id)).resolves.toMatchObject({ version: 'v1' });
  }, 120_000);

  it('runs the build the tests need, and keeps a file that only became executable', async () => {
    const built = (text: string) => text.replace('../src/', '../dist/');
    const x = await finishedTask(
      { 'src/double.js': FIXED, 'test/double.test.js': built(NEW_TEST) },
      {
        files: {
          'build.js': "import { cpSync } from 'node:fs';\ncpSync('src', 'dist', { recursive: true });\n",
          'test/double.test.js': built(OLD_TEST),
          'scripts/run.sh': '#!/bin/sh\n',
        },
        chmod: ['scripts/run.sh'],
        gates: [{ gate: 'C', name: 'build', argv: ['node', 'build.js'], timeoutMs: 60_000 }, COMMAND],
      },
    );
    const made = await replayTask(x.deps, x.task.id);
    const [c] = (await loadDataset(x.replayDir, made.dataset, made.version)).cases;
    expect(c!.definition.hidden.map((h) => h.name)).toEqual(['build', 'tests']);
    expect(statSync(join(c!.dir, 'solution', 'scripts', 'run.sh')).mode & 0o111).not.toBe(0);
  }, 120_000);

  it('gives two requests for one task the same dataset, on an installation that never validated', async () => {
    const x = await finishedTask({ 'src/double.js': FIXED, 'test/double.test.js': NEW_TEST });
    const scratchRoot = join(x.replayDir, '..', `never-made-${x.task.id}`, 'scratch');
    const deps = { ...x.deps, check: { sandbox: 'host' as const, scratchRoot } };
    const [a, b] = await Promise.all([replayTask(deps, x.task.id), replayTask(deps, x.task.id)]);
    expect(a).toEqual(b);
    const dataset = await loadDataset(x.replayDir, a.dataset, a.version);
    expect(dataset.manifest).not.toBeNull();
  }, 120_000);

  it.each([
    [
      'the tests pass without the change',
      { 'src/double.js': FIXED, 'test/double.test.js': `${OLD_TEST}\n` },
      /passes before any work/,
    ],
    ['the change has no test', { 'src/double.js': FIXED }, /tests and other files/],
  ])(
    'keeps nothing when %s',
    async (_why, change, message) => {
      const x = await finishedTask(change as Record<string, string>);
      await expect(replayTask(x.deps, x.task.id)).rejects.toThrow(message);
      expect(await listFiles(x.replayDir)).toEqual([]);
    },
    120_000,
  );
});
