// Regression tests for the second Codex review of PR #1 (on 724bb9d).
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { InMemoryFactoryStore, JobWorker, makeEvent } from '@factory/orchestration';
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
const approvePending = async (h: Harness, id: string) => {
  const [a] = await h.service.listApprovals({ taskId: id, status: 'pending' });
  await h.service.decideApproval(a!.id, 'approve', 'lead', null);
};
const ev = (h: Harness, taskId: string, from: string, to: string) =>
  makeEvent('task.transitioned', { projectId: h.projectId, taskId, correlationId: 'c' }, 'test', {
    from,
    to,
    reason: 'test setup',
  });

describe('Codex review 2 of PR #1: regressions', () => {
  it('P1: a heartbeat failure (database briefly down) is reported, not an unhandled rejection', async () => {
    const h = await harness({ implement: () => ({ ...writes, delayMs: 300 }) });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.enqueueRun(task.id, 'test');
    const store = h.store as InMemoryFactoryStore;
    store.heartbeatJob = async () => Promise.reject(new Error('connection refused'));
    const errors: string[] = [];
    const worker = new JobWorker(store, h.orchestrator, {
      owner: 'w1',
      heartbeatMs: 20,
      onError: (e) => errors.push(e.message),
    });
    await worker.process((await store.claimJob('w1', 60_000))!);
    expect((await h.service.getTask(task.id)).state).toBe('APPROVAL_PENDING');
    expect(errors.length).toBeGreaterThan(0);
    expect(new Set(errors)).toEqual(new Set(['connection refused']));
  });

  it('P2: post-merge effects are replayed when the task is already COMPLETED (dependents released)', async () => {
    class FailOnce extends InMemoryFactoryStore {
      armed = false;
      override async listKnowledge(...a: Parameters<InMemoryFactoryStore['listKnowledge']>) {
        if (this.armed) {
          this.armed = false;
          throw new Error('knowledge store unavailable');
        }
        return super.listKnowledge(...a);
      }
    }
    const store = new FailOnce();
    const h = await harness({ store });
    const first = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const dependent = await h.service.createTask(
      multiplyTask(h.projectId, { title: 'After first', allowedPaths: ['docs/**'], dependsOn: [first.id] }),
      'test',
    );
    await h.service.runNow(first.id);
    await approvePending(h, first.id);
    store.armed = true; // fails right after COMPLETED, while proposing lessons
    await expect(h.service.mergeNow(first.id, 'lead')).rejects.toThrow('knowledge store unavailable');
    expect((await h.service.getTask(first.id)).state).toBe('COMPLETED');
    expect((await h.service.getTask(dependent.id)).state).toBe('BLOCKED');
    // The retried merge job finds the task COMPLETED and finishes the effects.
    expect((await h.orchestrator.mergeTask(first.id, { actor: 'job-worker' })).state).toBe('COMPLETED');
    expect((await h.service.getTask(dependent.id)).state).toBe('READY');
  });

  it('P2: with no provider independent of the implementer, findings are kept (no self-verification)', async () => {
    const changes = {
      structuredOutput: {
        verdict: 'changes_required',
        findings: [
          {
            id: 'F-1',
            severity: 'high',
            category: 'correctness',
            file: 'src/math.js',
            lineStart: 1,
            description: 'bug',
            evidence: 'e',
            recommendation: 'r',
          },
        ],
        requirementsValidated: [],
        remainingRisks: [],
      },
    };
    // Codex implements AND reviews (allowed below high risk when it is the only provider).
    const h = await harness({
      implement: (req, i) =>
        req.mode === 'review'
          ? i === 0
            ? changes
            : { structuredOutput: approve(req.acceptanceCriteria) }
          : writes,
      verify: () => ({
        structuredOutput: {
          verdicts: [{ findingId: 'F-1', verdict: 'refuted', evidence: 'self-exoneration' }],
        },
      }),
      config: { providerPreference: ['codex'] },
    });
    const task = await h.service.createTask(
      multiplyTask(h.projectId, { implementerProvider: 'codex', reviewerProvider: 'codex' }),
      'test',
    );
    const done = await h.service.runNow(task.id);
    expect(done).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 1 }); // the finding drove a repair
    expect(h.implementer.requests.some((r) => r.mode === 'verify')).toBe(false);
    expect((await h.service.taskDetail(task.id)).reviews[0]!.verification).toEqual([
      expect.objectContaining({ findingId: 'F-1', verdict: 'inconclusive', provider: 'none' }),
    ]);
  });

  it('P2: a task resumed in ASSIGNED re-checks file ownership before any work', async () => {
    const h = await harness();
    const owner = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(owner.id)).state).toBe('APPROVAL_PENDING');
    const resumed = await h.service.createTask(multiplyTask(h.projectId, { title: 'Overlapping' }), 'test');
    // Simulate a crash right after it took ASSIGNED (before the ownership check).
    await h.store.transitionTask(resumed.id, 'READY', 'ASSIGNED', ev(h, resumed.id, 'READY', 'ASSIGNED'), {
      implementerProvider: 'codex',
      reviewerProvider: 'claude-code',
    });
    const before = h.implementer.requests.length;
    await expect(h.service.runNow(resumed.id)).rejects.toMatchObject({
      code: 'WORKSPACE_LOCKED',
      details: { deferred: true },
    });
    expect((await h.service.getTask(resumed.id)).state).toBe('READY');
    expect(h.implementer.requests.length).toBe(before);
  });

  it('P2: after a PR merges on the host, the local target is refreshed before dependents start', async () => {
    const h = await harness({
      withRemote: true,
      integration: { mode: 'pull-request', remote: 'origin', draft: true },
      pullRequests: new GhCliPullRequestHost({ ghPath: resolve('tests/fixtures/bin/fake-gh.mjs') }),
    });
    const first = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const dependent = await h.service.createTask(
      multiplyTask(h.projectId, { title: 'Uses multiply', allowedPaths: ['docs/**'], dependsOn: [first.id] }),
      'test',
    );
    await h.service.runNow(first.id);
    await approvePending(h, first.id);
    await h.service.mergeNow(first.id, 'lead'); // pushes the branch, opens PR #1

    // "GitHub" merges the PR: a merge commit on the remote's main.
    const clone = mkdtempSync(join(tmpdir(), 'host-'));
    await git(clone, ['clone', '-q', h.remote!, '.']);
    const id = ['-c', 'user.name=gh', '-c', 'user.email=gh@example.com', '-c', 'commit.gpgsign=false'];
    await git(clone, [
      ...id,
      'merge',
      '--no-ff',
      '-q',
      '-m',
      'Merge pull request #1',
      'origin/factory/feature/TASK-001',
    ]);
    await git(clone, ['push', '-q', 'origin', 'main']);
    const remoteMain = (await git(clone, ['rev-parse', 'HEAD'])).stdout.trim();
    const state = JSON.parse(readFileSync(join(h.repo, '.git/fake-gh.json'), 'utf8'));
    Object.assign(state.prs[0], { state: 'MERGED', mergeCommit: remoteMain });
    writeFileSync(join(h.repo, '.git/fake-gh.json'), JSON.stringify(state));

    await h.service.syncPullRequests();
    expect((await h.service.getTask(first.id)).state).toBe('COMPLETED');
    expect((await git(h.repo, ['rev-parse', 'refs/heads/main'])).stdout.trim()).toBe(remoteMain);
    expect(readFileSync(join(h.repo, 'src/math.js'), 'utf8')).toContain('multiply'); // clean checkout fast-forwarded
    expect((await h.service.getTask(dependent.id)).state).toBe('READY');
    expect((await h.service.runNow(dependent.id)).baselineSha).toBe(remoteMain);
  });
});
