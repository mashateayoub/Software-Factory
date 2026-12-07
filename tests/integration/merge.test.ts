import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeEvent, JobWorker } from '@factory/orchestration';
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

const writesCorrect = {
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
};

const harness = () =>
  createHarness({
    implement: () => writesCorrect,
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
  });

const humanCommit = async (repo: string, file: string, content: string, msg = 'human change') => {
  writeFileSync(join(repo, file), content);
  await git(repo, ['add', file]);
  await git(repo, [
    '-c',
    'user.name=human',
    '-c',
    'user.email=h@example.com',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    msg,
  ]);
};

const sha = async (repo: string, ref: string) => (await git(repo, ['rev-parse', ref])).stdout.trim();

/** Create a task, run it to APPROVAL_PENDING and grant the approval. */
async function approvedTask(h: Harness, extra: Record<string, unknown> = {}) {
  const task = await h.service.createTask(multiplyTask(h.projectId, extra), 'test');
  expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
  const [approval] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });
  await h.service.decideApproval(approval!.id, 'approve', 'alice', 'ship it');
  expect((await h.service.getTask(task.id)).state).toBe('APPROVED');
  return { task, approval: approval! };
}

const transitions = async (h: Harness, taskId: string) =>
  (await h.store.listAudit({ taskId, limit: 500 }))
    .filter((e) => e.type === 'task.transitioned')
    .map((e) => e.payload.to);

describe('merge: APPROVED → MERGING → MERGED → COMPLETED', () => {
  it('fast-forwards the clean human checkout to exactly the approved commit and cleans up', async () => {
    const h = await harness();
    const { task, approval } = await approvedTask(h);
    const worktree = (await h.service.getTask(task.id)).worktreePath!;
    expect(existsSync(worktree)).toBe(true);

    const done = await h.service.mergeNow(task.id, 'alice');
    expect(done.state).toBe('COMPLETED');
    expect(done.worktreePath).toBeNull();
    expect(await sha(h.repo, 'refs/heads/main')).toBe(approval.boundSha);
    // The checked-out main was fast-forwarded in place (it was clean), so the human sees the change.
    expect(readFileSync(join(h.repo, 'src/math.js'), 'utf8')).toContain('multiply');
    expect((await git(h.repo, ['status', '--porcelain'])).stdout.trim()).toBe('');
    expect(existsSync(worktree)).toBe(false);
    expect(await sha(h.repo, 'refs/heads/factory/feature/TASK-001')).toBe(approval.boundSha); // branch kept

    expect((await transitions(h, task.id)).slice(-3)).toEqual(['MERGING', 'MERGED', 'COMPLETED']);
    const step = await h.store.getStep(task.id, 1, 'merge', 0);
    expect(step?.output).toMatchObject({
      approvalId: approval.id,
      approvedSha: approval.boundSha,
      mergedSha: approval.boundSha,
      via: 'fast-forward:checkout-fast-forward',
      revalidation: null,
    });
  });

  it('builds a merge commit when the target moved, revalidates it, then publishes', async () => {
    const h = await harness();
    const { task, approval } = await approvedTask(h);
    await humanCommit(h.repo, 'README.md', '# tiny\n', 'docs: readme');
    const humanHead = await sha(h.repo, 'HEAD');

    const done = await h.service.mergeNow(task.id, 'alice');
    expect(done.state).toBe('COMPLETED');
    const main = await sha(h.repo, 'refs/heads/main');
    const parents = (await git(h.repo, ['rev-list', '--parents', '-n', '1', main])).stdout.trim().split(' ');
    expect(parents.slice(1)).toEqual([humanHead, approval.boundSha]);
    const msg = (await git(h.repo, ['log', '-1', '--format=%an%n%B', main])).stdout;
    expect(msg).toContain('Software Factory');
    expect(msg).toContain(`Factory-Approval: ${approval.id}`);
    expect(readFileSync(join(h.repo, 'README.md'), 'utf8')).toBe('# tiny\n');
    expect(readFileSync(join(h.repo, 'src/math.js'), 'utf8')).toContain('multiply');

    const reval = await h.store.getStep(task.id, 1, 'merge-revalidation', 0);
    expect(reval?.output).toMatchObject({ mergeSha: main, passed: true });
    expect((await h.store.getStep(task.id, 1, 'merge', 0))?.output.via).toBe('merge:checkout-fast-forward');
    // The throwaway merge worktree is gone; only the human checkout remains registered.
    const worktrees = (await git(h.repo, ['worktree', 'list', '--porcelain'])).stdout;
    expect(worktrees.match(/^worktree /gm)).toHaveLength(1);
  });

  it('a conflicting target yields MERGE_CONFLICT; retry archives the branch and restarts from the new target', async () => {
    const h = await harness();
    const { task, approval } = await approvedTask(h);
    await humanCommit(h.repo, 'src/math.js', 'export function add(a, b) { return b + a; }\n', 'tweak add');
    const humanHead = await sha(h.repo, 'HEAD');

    const conflicted = await h.service.mergeNow(task.id, 'alice');
    expect(conflicted.state).toBe('MERGE_CONFLICT');
    expect(await sha(h.repo, 'refs/heads/main')).toBe(humanHead); // nothing published
    const audit = await h.store.listAudit({ taskId: task.id, limit: 500 });
    expect(audit.find((e) => e.type === 'merge.conflict')?.payload.files).toEqual(['src/math.js']);

    const retried = await h.service.retryTask(task.id, 'alice', 'restart on current main');
    expect(retried).toMatchObject({ state: 'READY', runNumber: 2, branch: null, baselineSha: null });
    expect(await sha(h.repo, 'refs/heads/factory/archive/TASK-001-run1')).toBe(approval.boundSha);

    const rerun = await h.service.runNow(task.id);
    expect(rerun.state).toBe('APPROVAL_PENDING');
    expect(rerun.baselineSha).toBe(humanHead);
    const [second] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });
    await h.service.decideApproval(second!.id, 'approve', 'alice', null);
    expect((await h.service.mergeNow(task.id, 'alice')).state).toBe('COMPLETED');
    expect(await sha(h.repo, 'refs/heads/main')).toBe(second!.boundSha);
  });

  it('fails the merge (and publishes nothing) when gates fail on the merged tree', async () => {
    const h = await harness();
    const { task } = await approvedTask(h);
    // A semantic conflict: no textual overlap, but the combination breaks the tests.
    await humanCommit(
      h.repo,
      'test/no-multiply.test.js',
      "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport * as m from '../src/math.js';\ntest('no multiply yet', () => assert.equal(m.multiply, undefined));\n",
    );
    const humanHead = await sha(h.repo, 'HEAD');
    const failed = await h.service.mergeNow(task.id, 'alice');
    expect(failed.state).toBe('FAILED');
    expect(await sha(h.repo, 'refs/heads/main')).toBe(humanHead);
    const reval = await h.store.getStep(task.id, 1, 'merge-revalidation', 0);
    expect(reval?.output).toMatchObject({ passed: false });
    expect(String(reval?.output.evidenceText)).toContain('no multiply yet');
  });

  it('refuses while the target checkout has uncommitted changes, leaving the task APPROVED', async () => {
    const h = await harness();
    const { task } = await approvedTask(h);
    writeFileSync(join(h.repo, 'CLAUDE.md'), '# local edit\n');
    const before = await sha(h.repo, 'refs/heads/main');
    await expect(h.service.mergeNow(task.id, 'alice')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await h.service.getTask(task.id)).state).toBe('APPROVED');
    expect(await sha(h.repo, 'refs/heads/main')).toBe(before);
    expect(readFileSync(join(h.repo, 'CLAUDE.md'), 'utf8')).toBe('# local edit\n'); // human work untouched

    await git(h.repo, ['checkout', '--', 'CLAUDE.md']);
    expect((await h.service.mergeNow(task.id, 'alice')).state).toBe('COMPLETED');
  });

  it('refuses when the branch moved after approval, and refuses unapproved tasks', async () => {
    const h = await harness();
    const pending = await h.service.createTask(multiplyTask(h.projectId, { key: 'TASK-900' }), 'test');
    // Never run: a READY task is not approved. (Running it would make it own src/** and test/**.)
    await expect(h.service.mergeNow(pending.id, 'alice')).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });

    const { task } = await approvedTask(h);
    const wt = (await h.service.getTask(task.id)).worktreePath!;
    await humanCommit(wt, 'src/extra.js', 'export const x = 1;\n', 'sneaky change after approval');
    await expect(h.service.mergeNow(task.id, 'alice')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await h.service.getTask(task.id)).state).toBe('APPROVED');
  });

  it('resumes an interrupted merge whose result was already published', async () => {
    const h = await harness();
    const { task, approval } = await approvedTask(h);
    // Simulate a crash after the ref moved but before MERGED was recorded.
    await git(h.repo, ['merge', '--ff-only', '-q', approval.boundSha]);
    await h.store.transitionTask(
      task.id,
      'APPROVED',
      'MERGING',
      makeEvent(
        'task.transitioned',
        { projectId: h.projectId, taskId: task.id, correlationId: 'c' },
        'test',
        {
          from: 'APPROVED',
          to: 'MERGING',
          reason: 'crash simulation',
        },
      ),
    );
    const done = await h.service.mergeNow(task.id, 'alice');
    expect(done.state).toBe('COMPLETED');
    expect((await h.store.getStep(task.id, 1, 'merge', 0))?.output.via).toBe('already-merged');
  });

  it('releases BLOCKED dependents once their prerequisites complete', async () => {
    const h = await harness();
    const first = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const dependent = await h.service.createTask(
      multiplyTask(h.projectId, { title: 'Use multiply', dependsOn: [first.id] }),
      'test',
    );
    expect(dependent.state).toBe('BLOCKED');
    await h.service.runNow(first.id);
    const [approval] = await h.service.listApprovals({ taskId: first.id, status: 'pending' });
    await h.service.decideApproval(approval!.id, 'approve', 'alice', null);
    await h.service.mergeNow(first.id, 'alice');
    expect((await h.service.getTask(dependent.id)).state).toBe('READY');
    const audit = await h.store.listAudit({ taskId: dependent.id, limit: 100 });
    expect(audit.find((e) => e.type === 'task.unblocked')?.payload.releasedBy).toBe('TASK-001');
  });

  it('approve --merge enqueues a durable merge job the worker completes; caller errors are not retried', async () => {
    const h = await harness();
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const [approval] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });

    // Dirty checkout: the merge job is dead-lettered after one attempt and the task stays APPROVED.
    writeFileSync(join(h.repo, 'CLAUDE.md'), '# local edit\n');
    await h.service.decideApproval(approval!.id, 'approve', 'alice', null, { merge: true });
    const worker = new JobWorker(h.store, h.orchestrator, { owner: 'w1' });
    const job = await h.store.claimJob('w1', 60_000);
    expect(job?.type).toBe('merge_task');
    await worker.process(job!);
    expect(await h.store.getJob(job!.id)).toMatchObject({ status: 'dead', attempts: 1 });
    expect((await h.service.getTask(task.id)).state).toBe('APPROVED');

    await git(h.repo, ['checkout', '--', 'CLAUDE.md']);
    await h.service.enqueueMerge(task.id, 'alice');
    const again = await h.store.claimJob('w1', 60_000);
    await worker.process(again!);
    expect(await h.store.getJob(again!.id)).toMatchObject({ status: 'succeeded' });
    expect((await h.service.getTask(task.id)).state).toBe('COMPLETED');
  });

  it('moves an unchecked-out target with compare-and-swap update-ref', async () => {
    const h = await harness();
    const { task, approval } = await approvedTask(h);
    await git(h.repo, ['checkout', '-q', '-b', 'human-topic']);
    const done = await h.service.mergeNow(task.id, 'alice');
    expect(done.state).toBe('COMPLETED');
    expect(await sha(h.repo, 'refs/heads/main')).toBe(approval.boundSha);
    expect((await h.store.getStep(task.id, 1, 'merge', 0))?.output.via).toBe('fast-forward:update-ref');
    expect(readFileSync(join(h.repo, 'src/math.js'), 'utf8')).not.toContain('multiply'); // human topic untouched
  });
});
