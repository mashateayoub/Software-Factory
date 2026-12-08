// Regression tests for the Codex review of PR #1 (each reproduces the reported scenario).
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ProviderHealth } from '@factory/contracts';
import { InMemoryFactoryStore, JobWorker, makeEvent, routeTask } from '@factory/orchestration';
import { GhCliPullRequestHost, git } from '@factory/workspace-manager';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

const writes = {
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
};
const harness = (extra: Partial<Parameters<typeof createHarness>[0]> = {}) =>
  createHarness({
    implement: () => writes,
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    ...extra,
  });
const approveAndRun = async (h: Harness, id: string) => {
  const [a] = await h.service.listApprovals({ taskId: id, status: 'pending' });
  await h.service.decideApproval(a!.id, 'approve', 'lead', null);
};

describe('Codex review of PR #1: regressions', () => {
  it('P1: a second concurrent run of the same task is refused (no second writer)', async () => {
    const h = await harness({ implement: () => ({ ...writes, delayMs: 400 }) });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const first = h.service.runNow(task.id);
    await new Promise((r) => setTimeout(r, 100));
    await expect(h.service.runNow(task.id)).rejects.toMatchObject({ code: 'WORKSPACE_LOCKED' });
    expect((await first).state).toBe('APPROVAL_PENDING');
    expect(h.implementer.requests.filter((r) => r.mode === 'implement')).toHaveLength(1);
  });

  it('P1: gate commands that modify the code under test fail the gates and are discarded', async () => {
    const h = await harness({
      gates: [
        {
          gate: 'C',
          name: 'format-in-write-mode',
          argv: ['node', '-e', "require('fs').writeFileSync('src/math.js','// rewritten\\n')"],
          timeoutMs: 30_000,
        },
        { gate: 'D', name: 'node-test', argv: ['node', '--test'], timeoutMs: 60_000 },
      ],
      config: { maxRepairCycles: 0 },
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const done = await h.service.runNow(task.id);
    expect(done.state).toBe('BLOCKED'); // gates can never pass while they rewrite the code
    const gates = (await h.service.taskDetail(task.id)).gates.map((g) => g.result);
    expect(gates.find((g) => g.summary.includes('modified the code under test'))).toMatchObject({
      gate: 'C',
      status: 'FAILED',
    });
    expect(readFileSync(join(done.worktreePath!, 'src/math.js'), 'utf8')).toBe(CORRECT_MATH); // restored to the commit
    expect(h.reviewer.requests).toHaveLength(0);
  });

  it('P1: execution results are redacted before they are stored or returned', async () => {
    const token = ['ghp_', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('');
    const h = await harness({
      implement: () => ({
        ...writes,
        summary: `used ${token}`,
        structuredOutput: { ...implReport(), remainingIssues: [`token ${token}`] },
      }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const stored = JSON.stringify((await h.service.taskDetail(task.id)).executions);
    expect(stored).not.toContain(token);
    expect(stored).toContain('[REDACTED_GITHUB_TOKEN]');
  });

  it('P1: a polling failure (database briefly down) does not crash the worker', async () => {
    const h = await harness();
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.enqueueRun(task.id, 'test');
    const store = h.store as InMemoryFactoryStore;
    const real = store.claimJob.bind(store);
    let calls = 0;
    store.claimJob = async (...a) =>
      ++calls === 1 ? Promise.reject(new Error('connection refused')) : real(...a);
    const errors: string[] = [];
    const worker = new JobWorker(store, h.orchestrator, {
      owner: 'w1',
      pollMs: 50,
      onError: (e) => errors.push(e.message),
    });
    worker.start();
    await vi.waitFor(async () => expect((await h.service.getTask(task.id)).state).toBe('APPROVAL_PENDING'), {
      timeout: 10_000,
    });
    await worker.stop();
    expect(errors).toEqual(['connection refused']);
  });

  it('P2: a crash between the approval request and APPROVAL_PENDING resumes without stranding the task', async () => {
    // Codex's scenario: the worker dies right when the approval request is being created.
    class CrashOnce extends InMemoryFactoryStore {
      crashed = false;
      override async createApproval(...args: Parameters<InMemoryFactoryStore['createApproval']>) {
        if (!this.crashed) {
          this.crashed = true;
          throw new Error('worker died');
        }
        return super.createApproval(...args);
      }
    }
    const h = await harness({ store: new CrashOnce() });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await expect(h.service.runNow(task.id)).rejects.toThrow('worker died');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    expect(await h.service.listApprovals({ taskId: task.id })).toHaveLength(1);
  });

  it('P2: retry and run never let a task overtake an unfinished prerequisite', async () => {
    const h = await harness();
    const first = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const second = await h.service.createTask(
      multiplyTask(h.projectId, { title: 'Needs first', allowedPaths: ['docs/**'], dependsOn: [first.id] }),
      'test',
    );
    expect(second.state).toBe('BLOCKED');
    await expect(h.service.retryTask(second.id, 'test')).rejects.toThrow(
      /waiting for dependencies: TASK-001/,
    );
    // Even if something made it READY, running it puts it back to BLOCKED.
    await h.store.transitionTask(
      second.id,
      'BLOCKED',
      'READY',
      makeEvent(
        'task.transitioned',
        { projectId: h.projectId, taskId: second.id, correlationId: 'c' },
        'test',
        { from: 'BLOCKED', to: 'READY', reason: 'forced' },
      ),
    );
    expect((await h.service.runNow(second.id)).state).toBe('BLOCKED');
    expect(h.implementer.requests).toHaveLength(0);
  });

  it('P2: high-risk work never keeps an explicitly requested same-provider reviewer', () => {
    const health = (ids: string[]) =>
      ids.map((provider) => ({ provider, status: 'healthy' }) as ProviderHealth);
    const base = {
      requestedImplementer: 'codex' as const,
      requestedReviewer: 'codex' as const,
      risk: 'critical' as const,
      preference: ['codex', 'claude-code'] as Array<'codex' | 'claude-code'>,
    };
    expect(routeTask({ ...base, health: health(['codex', 'claude-code']) })).toMatchObject({
      implementer: 'codex',
      reviewer: 'claude-code',
      crossProvider: true,
    });
    expect(routeTask({ ...base, health: health(['codex']) })).toMatchObject({ blocked: true });
    expect(routeTask({ ...base, risk: 'medium', health: health(['codex', 'claude-code']) })).toMatchObject({
      reviewer: 'codex',
    }); // explicit choice allowed below high risk
  });

  it('P2: a retry after a closed pull request publishes a new one', async () => {
    const h = await harness({
      withRemote: true,
      integration: { mode: 'pull-request', remote: 'origin', draft: true },
      pullRequests: new GhCliPullRequestHost({ ghPath: resolve('tests/fixtures/bin/fake-gh.mjs') }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    await approveAndRun(h, task.id);
    await h.service.mergeNow(task.id, 'lead'); // opens PR #1
    const state = JSON.parse(readFileSync(join(h.repo, '.git/fake-gh.json'), 'utf8'));
    state.prs[0].state = 'CLOSED';
    (await import('node:fs')).writeFileSync(join(h.repo, '.git/fake-gh.json'), JSON.stringify(state));
    expect((await h.service.mergeNow(task.id, 'lead')).state).toBe('FAILED');

    expect(await h.service.retryTask(task.id, 'lead')).toMatchObject({
      pullRequestNumber: null,
      pullRequestUrl: null,
    });
    await h.service.runNow(task.id);
    await approveAndRun(h, task.id);
    expect(await h.service.mergeNow(task.id, 'lead')).toMatchObject({
      state: 'MERGING',
      pullRequestNumber: 2,
    });
    expect(
      (await git(h.remote!, ['rev-parse', 'refs/heads/factory/feature/TASK-001'])).stdout.trim(),
    ).toBeTruthy();
  });

  it('P2: automatic task keys never reuse an explicitly chosen key', async () => {
    const h = await harness();
    await h.service.createTask(multiplyTask(h.projectId, { key: 'TASK-002' }), 'test');
    const auto = await h.service.createTask(multiplyTask(h.projectId, { allowedPaths: ['docs/**'] }), 'test');
    expect(auto.key).toBe('TASK-003');
  });
});
