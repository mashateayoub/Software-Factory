import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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

const FAKE_GH = resolve('tests/fixtures/bin/fake-gh.mjs');

interface FakePr {
  number: number;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  headRefName: string;
  baseRefName: string;
  title: string;
  body: string;
  draft: boolean;
  mergeCommit: string | null;
  headRefOid: string | null;
  checks?: Array<Record<string, string>>;
}
interface FakeGhState {
  prs: FakePr[];
  calls: string[][];
}
const ghState = (repo: string): FakeGhState =>
  JSON.parse(readFileSync(join(repo, '.git', 'fake-gh.json'), 'utf8')) as FakeGhState;
const setGhState = (repo: string, s: FakeGhState) =>
  writeFileSync(join(repo, '.git', 'fake-gh.json'), JSON.stringify(s));
/** Simulate a human acting on the code host. */
const hostAction = (repo: string, number: number, patch: Partial<FakePr>) => {
  const s = ghState(repo);
  Object.assign(
    s.prs.find((p) => p.number === number)!,
    patch,
  );
  setGhState(repo, s);
};
const createCalls = (repo: string) => ghState(repo).calls.filter((c) => c[0] === 'pr' && c[1] === 'create');
const sha = async (repo: string, ref: string) => (await git(repo, ['rev-parse', ref])).stdout.trim();

const prHarness = (opts: { host?: boolean; draft?: boolean } = {}) =>
  createHarness({
    implement: () => ({
      edits: [
        { path: 'src/math.js', content: CORRECT_MATH },
        { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
      ],
      structuredOutput: implReport('SECRET-SELF-ASSESSMENT: flawless'),
    }),
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    withRemote: true,
    integration: { mode: 'pull-request', remote: 'origin', draft: opts.draft ?? true },
    ...(opts.host === false ? {} : { pullRequests: new GhCliPullRequestHost({ ghPath: FAKE_GH }) }),
  });

async function approved(h: Harness, extra: Record<string, unknown> = {}) {
  const task = await h.service.createTask(multiplyTask(h.projectId, extra), 'test');
  expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
  const [approval] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });
  await h.service.decideApproval(approval!.id, 'approve', 'alice', null);
  return { task, approval: approval! };
}

describe('pull-request integration', () => {
  it('pushes the approved commit, opens one draft PR with evidence, and completes when the host merges it', async () => {
    const h = await prHarness();
    const { task, approval } = await approved(h);
    const mainBefore = await sha(h.repo, 'refs/heads/main');

    const opened = await h.service.mergeNow(task.id, 'alice');
    expect(opened).toMatchObject({
      state: 'MERGING',
      pullRequestNumber: 1,
      pullRequestUrl: 'https://github.example/acme/tiny/pull/1',
    });
    // Exactly the approved commit was pushed; the local default branch is untouched.
    expect(await sha(h.remote!, 'refs/heads/factory/feature/TASK-001')).toBe(approval.boundSha);
    expect(await sha(h.repo, 'refs/heads/main')).toBe(mainBefore);

    const [pr] = ghState(h.repo).prs;
    expect(pr).toMatchObject({
      headRefName: 'factory/feature/TASK-001',
      baseRefName: 'main',
      title: 'TASK-001: Add multiply',
      draft: true,
    });
    expect(pr!.body).toContain(`Factory-Task: ${task.id}`);
    expect(pr!.body).toContain('D PASSED');
    expect(pr!.body).toContain('Independent review (claude-code): approved');
    expect(pr!.body).toContain('Approved by alice');
    expect(pr!.body).not.toContain('SECRET-SELF-ASSESSMENT');

    // While the PR is open, merging again (or a sync sweep) changes nothing and never duplicates the PR.
    expect((await h.service.mergeNow(task.id, 'alice')).state).toBe('MERGING');
    expect(await h.service.syncPullRequests()).toEqual([]);
    expect(createCalls(h.repo)).toHaveLength(1);

    hostAction(h.repo, 1, { state: 'MERGED', mergeCommit: 'f'.repeat(40), headRefOid: approval.boundSha });
    const changed = await h.service.syncPullRequests();
    expect(changed.map((t) => [t.key, t.state])).toEqual([['TASK-001', 'COMPLETED']]);
    const step = await h.store.getStep(task.id, 1, 'merge', 0);
    expect(step?.output).toMatchObject({
      via: 'pull-request',
      mergedSha: 'f'.repeat(40),
      matchesApproval: true,
      pullRequest: 'https://github.example/acme/tiny/pull/1',
    });
    const audit = await h.store.listAudit({ taskId: task.id, limit: 500 });
    expect(audit.some((e) => e.type === 'policy.violation')).toBe(false);
  });

  it('reuses an already-open PR after a crash instead of creating a duplicate', async () => {
    const h = await prHarness({ draft: false });
    const { task } = await approved(h);
    setGhState(h.repo, {
      calls: [],
      prs: [
        {
          number: 7,
          url: 'https://github.example/acme/tiny/pull/7',
          state: 'OPEN',
          headRefName: 'factory/feature/TASK-001',
          baseRefName: 'main',
          title: 'TASK-001: Add multiply',
          body: '',
          draft: false,
          mergeCommit: null,
          headRefOid: null,
        },
      ],
    });
    const t = await h.service.mergeNow(task.id, 'alice');
    expect(t).toMatchObject({ state: 'MERGING', pullRequestNumber: 7 });
    expect(createCalls(h.repo)).toHaveLength(0);
  });

  it('a PR closed without merging fails the task', async () => {
    const h = await prHarness();
    const { task } = await approved(h);
    await h.service.mergeNow(task.id, 'alice');
    hostAction(h.repo, 1, { state: 'CLOSED' });
    expect((await h.service.mergeNow(task.id, 'alice')).state).toBe('FAILED');
  });

  it('records a policy violation when the merged PR head is not the approved commit', async () => {
    const h = await prHarness();
    const { task } = await approved(h);
    await h.service.mergeNow(task.id, 'alice');
    hostAction(h.repo, 1, { state: 'MERGED', mergeCommit: 'e'.repeat(40), headRefOid: 'd'.repeat(40) });
    expect((await h.service.mergeNow(task.id, 'alice')).state).toBe('COMPLETED');
    expect((await h.store.getStep(task.id, 1, 'merge', 0))?.output.matchesApproval).toBe(false);
    const audit = await h.store.listAudit({ taskId: task.id, limit: 500 });
    expect(audit.find((e) => e.type === 'policy.violation')?.payload).toMatchObject({
      violations: [expect.objectContaining({ mergedHead: 'd'.repeat(40) })],
    });
  });

  it('refuses PR projects without the remote, and PR merges without a configured host', async () => {
    const h = await prHarness({ host: false });
    await expect(
      h.service.createProject(
        {
          name: 'No remote',
          repositoryPath: h.repo,
          integration: { mode: 'pull-request', remote: 'upstream' },
        },
        'test',
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    const { task } = await approved(h);
    await expect(h.service.mergeNow(task.id, 'alice')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await h.service.getTask(task.id)).state).toBe('APPROVED');
  });

  const check = (name: string, conclusion: string) => ({
    name,
    status: conclusion ? 'COMPLETED' : 'IN_PROGRESS',
    conclusion,
    detailsUrl: 'https://github.example/acme/tiny/actions/runs/7/job/42',
  });
  const requiring = async () => {
    const h = await prHarness();
    await h.service.updateProject(
      h.projectId,
      { integration: { mode: 'pull-request', remote: 'origin', draft: true, requiredChecks: ['quality'] } },
      'me',
    );
    const { task } = await approved(h);
    await h.service.mergeNow(task.id, 'alice');
    return { h, task };
  };

  it('a task is not complete while a required check is missing, running or failing', async () => {
    const { h, task } = await requiring();
    const merged = { state: 'MERGED', mergeCommit: await sha(h.repo, 'main') } as const;
    for (const checks of [[], [check('other', 'SUCCESS')], [check('quality', '')]]) {
      hostAction(h.repo, 1, { ...merged, checks });
      await h.service.syncPullRequests();
      expect((await h.service.getTask(task.id)).state).toBe('MERGING');
    }
    const violations = (await h.store.listAudit({ taskId: task.id })).filter(
      (e) => e.type === 'policy.violation',
    );
    expect(violations).toHaveLength(1); // said once, not on every look
    hostAction(h.repo, 1, { checks: [check('quality', 'FAILURE'), check('quality', 'SUCCESS')] }); // run again
    await h.service.syncPullRequests();
    const done = await h.service.getTask(task.id);
    expect(done).toMatchObject({ state: 'COMPLETED', checks: [{ name: 'quality', state: 'success' }] });
  });

  it('a failed pipeline is repaired once, with its log, on the same pull request', async () => {
    const { h, task } = await requiring();
    hostAction(h.repo, 1, { checks: [check('quality', 'FAILURE')] });
    await h.service.syncPullRequests();
    expect(await h.service.getTask(task.id)).toMatchObject({ state: 'READY', runNumber: 2 });
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING'); // a new approval is needed
    const repair = h.implementer.requests.filter((r) => r.mode === 'implement').at(-1)!;
    expect(JSON.stringify(repair.context)).toContain('log of job 42: expected 6 got 5');

    // A person sees the same log, also after the run that repairs it.
    expect((await h.service.taskDetail(task.id)).pipelineFailures).toMatchObject([
      { runNumber: 1, checks: 'quality', log: expect.stringContaining('expected 6 got 5') },
    ]);

    const [again] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });
    await h.service.decideApproval(again!.id, 'approve', 'alice', null);
    await h.service.mergeNow(task.id, 'alice');
    expect(createCalls(h.repo)).toHaveLength(1);
    await h.service.syncPullRequests(); // the check still fails: now a person decides
    expect(await h.service.getTask(task.id)).toMatchObject({ state: 'FAILED', runNumber: 2 });
  });
});
