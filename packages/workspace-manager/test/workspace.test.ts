import { describe, expect, it, beforeEach } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceManager, git } from '../src/index.js';

async function makeRepo(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'repo-'));
  await git(dir, ['init', '-q', '-b', 'main']);
  writeFileSync(join(dir, 'a.txt'), 'hello\n');
  await git(dir, ['add', '.']);
  await git(dir, [
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'init',
  ]);
  return dir;
}

describe('WorkspaceManager', () => {
  let repo: string;
  let wm: WorkspaceManager;
  beforeEach(async () => {
    repo = await makeRepo();
    wm = new WorkspaceManager(mkdtempSync(join(tmpdir(), 'ws-root-')));
  });

  it('creates an isolated worktree on a factory branch with a recorded baseline', async () => {
    const ws = await wm.acquire({
      projectSlug: 'p1',
      repoPath: repo,
      baseRef: 'main',
      taskKey: 'TASK-001',
      kind: 'feature',
      owner: 'w1',
    });
    expect(ws.branch).toBe('factory/feature/TASK-001');
    expect(ws.baselineSha).toBe(await wm.resolveRef(repo, 'main'));
    writeFileSync(join(ws.path, 'a.txt'), 'changed\n');
    writeFileSync(join(ws.path, 'b.txt'), 'new\n');
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('hello\n'); // main checkout untouched
    const d = await wm.diff(ws);
    expect(d.files).toEqual([
      { path: 'a.txt', status: 'modified' },
      { path: 'b.txt', status: 'added' },
    ]);
    expect(d.patch).toContain('+changed');
  });

  it('one writer per worktree: a live holder blocks even the same run; a crashed holder is recovered', async () => {
    const opts = {
      projectSlug: 'p1',
      repoPath: repo,
      baseRef: 'main',
      taskKey: 'TASK-002',
      kind: 'fix' as const,
      owner: 'w1',
    };
    const ws = await wm.acquire(opts);
    await expect(wm.acquire({ ...opts, owner: 'w2' })).rejects.toThrow(/locked by w1/);
    // Same run from a live process (e.g. a second concurrent request): still locked.
    await expect(wm.acquire(opts)).rejects.toThrow(/locked by w1/);

    // Crash recovery: the holder process is gone, so the same run may take over.
    writeFileSync(ws.lockPath, JSON.stringify({ owner: 'w1', pid: 2 ** 22 + 12345, host: hostname() }));
    const again = await wm.acquire(opts);
    expect(again.path).toBe(ws.path);
    expect(again.baselineSha).toBe(ws.baselineSha);

    // release() never removes a lock held by another process.
    writeFileSync(ws.lockPath, JSON.stringify({ owner: 'w1', pid: process.ppid, host: hostname() }));
    await wm.release(ws);
    expect(existsSync(ws.lockPath)).toBe(true);
  });

  it('commits as the factory and detects a moved baseline', async () => {
    const ws = await wm.acquire({
      projectSlug: 'p1',
      repoPath: repo,
      baseRef: 'main',
      taskKey: 'TASK-003',
      kind: 'feature',
      owner: 'w1',
    });
    expect(await wm.commit(ws, 'nothing')).toBeNull();
    writeFileSync(join(ws.path, 'c.txt'), 'c\n');
    const sha = await wm.commit(ws, 'TASK-003: add c');
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect((await git(ws.path, ['log', '-1', '--format=%an'])).stdout.trim()).toBe('Software Factory');
    expect(await wm.baselineMoved(ws, 'main')).toBe(false);
    writeFileSync(join(repo, 'a.txt'), 'human change\n');
    await git(repo, [
      '-c',
      'user.name=h',
      '-c',
      'user.email=h@h',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qam',
      'human',
    ]);
    expect(await wm.baselineMoved(ws, 'main')).toBe(true);
  });

  it('cleans up the worktree but keeps the branch', async () => {
    const ws = await wm.acquire({
      projectSlug: 'p1',
      repoPath: repo,
      baseRef: 'main',
      taskKey: 'TASK-004',
      kind: 'feature',
      owner: 'w1',
    });
    await wm.cleanup(ws);
    expect(existsSync(ws.path)).toBe(false);
    expect((await git(repo, ['branch', '--list', ws.branch])).stdout).toContain('TASK-004');
  });

  it('refuses to reuse a directory that is not a worktree of this repository', async () => {
    const other = await makeRepo();
    await wm
      .acquire({
        projectSlug: 'p1',
        repoPath: other,
        baseRef: 'main',
        taskKey: 'TASK-009',
        kind: 'feature',
        owner: 'w1',
      })
      .then((w) => wm.release(w));
    await expect(
      wm.acquire({
        projectSlug: 'p1',
        repoPath: repo,
        baseRef: 'main',
        taskKey: 'TASK-009',
        kind: 'feature',
        owner: 'w1',
      }),
    ).rejects.toThrow(/not a worktree of/);
  });

  it('rejects path traversal in identifiers', async () => {
    await expect(
      wm.acquire({
        projectSlug: '../x',
        repoPath: repo,
        baseRef: 'main',
        taskKey: 'TASK-005',
        kind: 'feature',
        owner: 'w',
      }),
    ).rejects.toThrow(/simple path segments/);
  });
});

describe('WorkspaceManager snapshots', () => {
  it('locks a snapshot across processes: live holders defer, crashed holders are taken over', async () => {
    const repo = await makeRepo();
    writeFileSync(join(repo, '.env'), 'SECRET=uncommitted\n');
    const root = mkdtempSync(join(tmpdir(), 'ws-root-'));
    const wm = new WorkspaceManager(root);
    const opts = {
      projectSlug: 'p1',
      repoPath: repo,
      ref: 'main',
      name: 'SPEC-001-run1',
      owner: 'spec:run1',
    };
    const snap = await wm.snapshot(opts);
    expect(readFileSync(join(snap.path, 'a.txt'), 'utf8')).toBe('hello\n');
    expect(existsSync(join(snap.path, '.env'))).toBe(false); // committed content only

    // Another process (simulated by a live pid that is not ours) holds it: deferred, never removed.
    writeFileSync(
      snap.lockPath,
      JSON.stringify({ owner: 'spec:run1', pid: process.ppid, host: hostname(), at: '' }),
    );
    await expect(wm.snapshot(opts)).rejects.toMatchObject({
      code: 'WORKSPACE_LOCKED',
      details: { deferred: true },
    });
    expect(existsSync(snap.path)).toBe(true);
    await wm.releaseSnapshot(snap); // not ours: neither the checkout nor the lock is touched
    expect(existsSync(snap.path)).toBe(true);

    // The holder crashed (same run, same host, dead pid): taken over and recreated.
    writeFileSync(
      snap.lockPath,
      JSON.stringify({ owner: 'spec:run1', pid: 2 ** 22 + 1, host: hostname(), at: '' }),
    );
    const again = await wm.snapshot(opts);
    await wm.releaseSnapshot(again);
    expect(existsSync(again.path)).toBe(false);
    expect(existsSync(again.lockPath)).toBe(false);
  });
});
