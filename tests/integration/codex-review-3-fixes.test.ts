// Regression tests for the third Codex review of PR #1 (on 91e6dd0).
import { describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeCodeProvider } from '@factory/claude-provider';
import { CodexProvider } from '@factory/codex-provider';
import { InMemoryFactoryStore, JobWorker } from '@factory/orchestration';
import { runToCompletion } from '@factory/provider-sdk';
import { DEFAULT_GATE_SANDBOX, gatesPassed, runGates } from '@factory/quality-gates';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
} from '../support/harness.js';
import { fixture, makeRequest } from '../support/request.js';

const writes = {
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
};

describe('Codex review 3 of PR #1: regressions', () => {
  it('P1: a failure while recording a job failure (database down) is reported, not unhandled', async () => {
    const h = await createHarness({
      implement: () => writes,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.enqueueRun(task.id, 'test');
    const store = h.store as InMemoryFactoryStore;
    h.orchestrator.runTask = async () => Promise.reject(new Error('task failed'));
    store.failJob = async () => Promise.reject(new Error('database down'));
    const errors: string[] = [];
    const worker = new JobWorker(store, h.orchestrator, {
      owner: 'w1',
      pollMs: 30,
      onError: (e) => errors.push(e.message),
    });
    worker.start();
    await vi.waitFor(() => expect(errors).toContain('database down'), { timeout: 5_000 });
    await worker.stop();
  });

  it.each([
    [
      'Claude Code',
      (env: Record<string, string>) =>
        new ClaudeCodeProvider({ binary: fixture('bin/fake-claude.mjs'), extraEnv: env, shellSandbox: true }),
      'jsonl/claude-implement.jsonl',
    ],
    [
      'Codex',
      (env: Record<string, string>) =>
        new CodexProvider({
          binary: fixture('bin/fake-codex.mjs'),
          extraEnv: env,
          codexHome: mkdtempSync(join(tmpdir(), 'ch-')),
        }),
      'jsonl/codex-implement.jsonl',
    ],
  ] as const)(
    'P1: %s: if recording events fails, the CLI is stopped before the run returns',
    async (_name, make, jsonl) => {
      const dir = mkdtempSync(join(tmpdir(), 'stop-'));
      const marker = join(dir, 'survived');
      const provider = make({ FAKE_FIXTURE: fixture(jsonl), FAKE_SLEEP_MS: '6000', FAKE_MARKER: marker });
      const started = Date.now();
      await expect(
        runToCompletion(provider, makeRequest({ workspacePath: dir }), (e) => {
          // Fail on the first event from the running CLI ('started' is emitted before it spawns).
          if (e.type !== 'started') throw new Error('cannot append to the events artifact');
        }),
      ).rejects.toThrow('cannot append');
      expect(Date.now() - started).toBeLessThan(5_000); // did not wait out the CLI
      await new Promise((r) => setTimeout(r, Math.max(0, 6_500 - (Date.now() - started))));
      expect(existsSync(marker)).toBe(false); // the process was terminated, not abandoned
    },
  );

  it('P2: configured security (E) commands fail when the sandbox cannot run them', async () => {
    const results = await runGates({
      workspacePath: mkdtempSync(join(tmpdir(), 'ws-')),
      artifactDir: mkdtempSync(join(tmpdir(), 'art-')),
      sandbox: DEFAULT_GATE_SANDBOX,
      docker: '/nonexistent/docker',
      commands: [
        { gate: 'E', name: 'audit', argv: ['npm', 'audit', '--audit-level=high'], timeoutMs: 60_000 },
      ],
    });
    expect(results.find((r) => r.gate === 'E' && r.summary.includes('not run'))).toMatchObject({
      status: 'FAILED',
      blocking: true,
    });
    expect(gatesPassed(results)).toBe(false);
  });

  it('P2: an expired approval parks the task as BLOCKED, from where it can be retried', async () => {
    const h = await createHarness({
      implement: () => writes,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
      config: { approvalTtlMs: 1 },
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const [a] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });
    await new Promise((r) => setTimeout(r, 10));
    await expect(h.service.decideApproval(a!.id, 'approve', 'lead', null)).rejects.toThrow(/expired/);
    expect((await h.service.getTask(task.id)).state).toBe('BLOCKED');
    expect(await h.service.retryTask(task.id, 'lead')).toMatchObject({ state: 'READY', runNumber: 2 });
  });
});
