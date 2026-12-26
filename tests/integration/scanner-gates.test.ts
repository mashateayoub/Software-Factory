// Gate E scanners inside the task workflow, with a stand-in docker that reads the real files it is given.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JobWorker } from '@factory/orchestration';
import { git } from '@factory/workspace-manager';
import {
  CORRECT_MATH,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

const bin = fileURLToPath(new URL('../fixtures/scanner-bin', import.meta.url));
const lock = (v: string) => JSON.stringify({ packages: { 'node_modules/lodash': { version: v } } });
const saved = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR };
let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'scanner-gates-'));
  process.env.PATH = `${bin}${delimiter}${saved.PATH}`;
  process.env.TMPDIR = tmp;
});
afterEach(() => {
  process.env.PATH = saved.PATH;
  if (saved.TMPDIR === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = saved.TMPDIR;
  rmSync(tmp, { recursive: true, force: true });
});

const harness = (versions: string[]) =>
  createHarness({
    implement: (_req, i) => ({
      edits: [
        { path: 'src/math.js', content: CORRECT_MATH },
        { path: 'package-lock.json', content: lock(versions[Math.min(i, versions.length - 1)]!) },
      ],
      structuredOutput: implReport(),
    }),
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
  });
const scanDeps = (h: Harness, mode: 'warn' | 'block') =>
  h.service.updateProject(
    h.projectId,
    {
      scanners: {
        dependencies: { mode, minSeverity: 'high' },
        staticAnalysis: { mode: 'off', minSeverity: 'high' },
        infrastructure: { mode: 'off', minSeverity: 'high' },
      },
    },
    'me',
  );
const task = (h: Harness) =>
  h.service.createTask(multiplyTask(h.projectId, { allowedPaths: ['src/**', 'package-lock.json'] }), 'me');

describe('gate E scanners in the workflow (ADR 0018)', () => {
  it('a vulnerable dependency is repaired before review, keeping the commit history', async () => {
    const h = await harness(['4.17.15', '4.17.21']);
    await scanDeps(h, 'block');
    const t = await task(h);
    expect(await h.service.runNow(t.id)).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 1 });
    const repair = h.implementer.requests.filter((r) => r.mode === 'implement')[1]!;
    expect(repair.context.find((c) => c.kind === 'test-evidence')!.content).toContain('CVE-2021-23337');
    expect(h.reviewer.requests.filter((r) => r.mode === 'review')).toHaveLength(1);
    const d = await h.service.taskDetail(t.id);
    // Only a leaked secret removes a commit from the history.
    expect(d.audit.some((e) => e.type === 'policy.violation')).toBe(false);
    const log = await git(h.repo, ['rev-list', '--count', `main..${d.task.branch}`]);
    expect(log.stdout.trim()).toBe('2');
  });

  it('warn mode shows the finding to the approver and does not block', async () => {
    const h = await harness(['4.17.15']);
    await scanDeps(h, 'warn');
    const t = await task(h);
    expect(await h.service.runNow(t.id)).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 0 });
    const d = await h.service.taskDetail(t.id);
    expect(d.approvals[0]!.evidence.gates).toContainEqual({
      gate: 'E',
      status: 'WARNING',
      summary: expect.stringContaining('CVE-2021-23337'),
    });
  });

  it('a person accepts the one finding that stops a task, and the approver sees it', async () => {
    const h = await harness(['4.17.15']);
    await scanDeps(h, 'block');
    const t = await task(h);
    expect((await h.service.runNow(t.id)).state).toBe('BLOCKED');
    const finding = (await h.service.taskDetail(t.id)).gates.at(-1)!.result.findings![0]!;
    expect(finding).toMatchObject({ id: 'GHSA-35jh-r3h4-6jhm', subject: 'lodash' });
    const until = new Date().toISOString().slice(0, 10); // holds today
    const input = {
      taskId: t.id,
      fingerprint: finding.fingerprint,
      reason: 'Not reachable from here',
      until,
    };
    await h.service.acceptFinding(h.projectId, 'ana', input);
    const other = await harness([]);
    await expect(other.service.acceptFinding(other.projectId, 'ana', input)).rejects.toThrow(/not found/);

    await h.service.retryTask(t.id, 'ana');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    const approval = (await h.service.taskDetail(t.id)).approvals.at(-1)!;
    expect(approval.evidence.gates).toContainEqual({
      gate: 'E',
      status: 'WARNING',
      summary: expect.stringMatching(/lodash 4\.17\.15 .* accepted by ana until .*: Not reachable from here/),
    });
  });

  it('a required scanner that cannot run retries the job without asking an agent to repair anything', async () => {
    const h = await harness(['4.17.21']);
    await scanDeps(h, 'block');
    const t = await task(h);
    writeFileSync(join(tmp, 'scanner-mode'), 'offline');
    await h.service.enqueueRun(t.id, 'me');
    const worker = new JobWorker(h.store, h.orchestrator, { owner: 'w', retryBaseMs: 0 });
    const first = (await h.store.claimJob('w', 60_000))!;
    await worker.process(first);
    expect((await h.store.getJob(first.id))!.status).toBe('queued');
    expect((await h.service.getTask(t.id)).state).toBe('VALIDATING');

    rmSync(join(tmp, 'scanner-mode')); // the network is back
    await worker.process((await h.store.claimJob('w', 60_000))!);
    expect(await h.service.getTask(t.id)).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 0 });
    expect(h.implementer.requests.filter((r) => r.mode === 'implement')).toHaveLength(1);
  });

  it('Codex review of PR #83: a secret leaves the history even when a required scanner cannot run', async () => {
    const h = await createHarness({
      implement: (_req, i) => ({
        edits: [
          { path: 'src/math.js', content: `${CORRECT_MATH}${i === 0 ? '// LEAKED-SECRET\n' : ''}` },
          { path: 'package-lock.json', content: lock('4.17.21') },
        ],
        structuredOutput: implReport(),
      }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    await scanDeps(h, 'block');
    const t = await task(h);
    writeFileSync(join(tmp, 'scanner-mode'), 'offline');
    // The secret is repaired at once; the repaired change then waits for the scanner.
    await expect(h.service.runNow(t.id)).rejects.toMatchObject({ code: 'GATE_UNAVAILABLE' });
    expect((await h.service.taskDetail(t.id)).audit.some((e) => e.type === 'policy.violation')).toBe(true);
    const branch = (await h.service.getTask(t.id)).branch!;
    const history = await git(h.repo, ['log', '-p', `main..${branch}`]);
    expect(history.stdout).toContain('multiply');
    expect(history.stdout).not.toContain('LEAKED-SECRET');

    rmSync(join(tmp, 'scanner-mode'));
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
  });

  it('a merge onto a moved target is scanned for what it adds', async () => {
    const h = await harness(['4.17.15']);
    const t = await task(h);
    await h.service.runNow(t.id); // scans are off: the vulnerable version reaches approval
    const approval = (await h.service.taskDetail(t.id)).approvals[0]!;
    await h.service.decideApproval(approval.id, 'approve', 'me', null);
    writeFileSync(join(h.repo, 'other.txt'), 'moved');
    await git(h.repo, ['add', '.']);
    await git(h.repo, ['-c', 'user.name=h', '-c', 'user.email=h@h', 'commit', '-qm', 'other work']);
    await scanDeps(h, 'block');
    const merged = await h.orchestrator.mergeTask(t.id, { actor: 'me' });
    expect(merged.state).toBe('FAILED');
    expect((await git(h.repo, ['ls-tree', '--name-only', 'main'])).stdout).not.toContain('package-lock.json');
  });
});
