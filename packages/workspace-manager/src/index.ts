import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { FactoryError, type TaskKind } from '@factory/contracts';
import { minimalEnv, runProcess, type ProcessOutcome } from '@factory/provider-sdk';

export const FACTORY_AUTHOR = [
  '-c',
  'user.name=Software Factory',
  '-c',
  'user.email=factory@localhost',
  '-c',
  'commit.gpgsign=false',
];

export async function git(
  cwd: string,
  args: string[],
  opts: { allowFailure?: boolean; timeoutMs?: number } = {},
): Promise<ProcessOutcome> {
  const r = await runProcess(['git', ...args], {
    cwd,
    env: minimalEnv(['GIT_CONFIG_NOSYSTEM']),
    timeoutMs: opts.timeoutMs ?? 60_000,
  });
  if (r.exitCode !== 0 && !opts.allowFailure)
    throw new FactoryError(
      'WORKSPACE_ERROR',
      `git ${args[0]} failed: ${r.stderr.trim() || r.stdout.trim()}`,
      { args, exitCode: r.exitCode },
    );
  return r;
}

export interface Workspace {
  path: string;
  branch: string;
  baselineSha: string;
  repoPath: string;
  lockPath: string;
}

export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
}

export interface ChangesBetween {
  /** For reading. */
  patch: string;
  /** Without context lines, so every line in it changed. */
  exact: string;
}

export interface WorkspaceDiff {
  files: ChangedFile[];
  patch: string;
  headSha: string;
}

const BRANCH_PREFIX: Record<TaskKind, string> = {
  feature: 'feature',
  fix: 'fix',
  refactor: 'refactor',
  security: 'security',
  docs: 'docs',
  test: 'test',
};

export const branchName = (kind: TaskKind, taskKey: string) => `factory/${BRANCH_PREFIX[kind]}/${taskKey}`;

const SAFE_SEGMENT = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * One git worktree per task, one writer per worktree (exclusive lock file).
 * The repository's own working tree is never written to, with one exception: an approved
 * merge fast-forwards a checked-out target branch, and only when that checkout is clean.
 */
export interface Snapshot {
  path: string;
  sha: string;
  repoPath: string;
  lockPath: string;
}

export class WorkspaceManager {
  readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }

  private paths(projectSlug: string, taskKey: string) {
    if (!SAFE_SEGMENT.test(projectSlug) || !SAFE_SEGMENT.test(taskKey))
      throw new FactoryError('VALIDATION_FAILED', 'project slug and task key must be simple path segments');
    const base = join(this.root, projectSlug);
    return { worktree: join(base, 'worktrees', taskKey), lock: join(base, 'locks', `${taskKey}.lock`) };
  }

  async resolveRef(repoPath: string, ref: string): Promise<string> {
    return (await git(repoPath, ['rev-parse', '--verify', `${ref}^{commit}`])).stdout.trim();
  }

  /** Create (or re-attach to, after a crash) the task's worktree and take the writer lock. */
  async acquire(opts: {
    projectSlug: string;
    repoPath: string;
    baseRef: string;
    taskKey: string;
    kind: TaskKind;
    owner: string;
    baselineSha?: string;
  }): Promise<Workspace> {
    const { worktree, lock } = this.paths(opts.projectSlug, opts.taskKey);
    await mkdir(join(this.root, opts.projectSlug, 'locks'), { recursive: true });
    await this.lock(lock, opts.owner);
    try {
      const branch = branchName(opts.kind, opts.taskKey);
      const exists = await stat(worktree).then(
        () => true,
        () => false,
      );
      if (exists) {
        // Only re-attach to a directory that git knows as a worktree of *this* repository.
        const list = (await git(opts.repoPath, ['worktree', 'list', '--porcelain'])).stdout;
        const registered = list.split('\n').some((l) => l === `worktree ${worktree}`);
        if (!registered)
          throw new FactoryError(
            'WORKSPACE_ERROR',
            `${worktree} exists but is not a worktree of ${opts.repoPath}; refusing to reuse or delete it`,
            { worktree },
          );
        const current = (await git(worktree, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
        if (current !== branch)
          throw new FactoryError(
            'WORKSPACE_ERROR',
            `worktree ${worktree} is on ${current}, expected ${branch}`,
          );
        const baselineSha =
          opts.baselineSha ?? (await git(opts.repoPath, ['merge-base', opts.baseRef, branch])).stdout.trim();
        return { path: worktree, branch, baselineSha, repoPath: opts.repoPath, lockPath: lock };
      }
      const baselineSha = opts.baselineSha ?? (await this.resolveRef(opts.repoPath, opts.baseRef));
      const branchExists =
        (
          await git(opts.repoPath, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], {
            allowFailure: true,
          })
        ).exitCode === 0;
      await mkdir(join(this.root, opts.projectSlug, 'worktrees'), { recursive: true });
      await git(
        opts.repoPath,
        branchExists
          ? ['worktree', 'add', worktree, branch]
          : ['worktree', 'add', '-b', branch, worktree, baselineSha],
      );
      return { path: worktree, branch, baselineSha, repoPath: opts.repoPath, lockPath: lock };
    } catch (e) {
      await rm(lock, { force: true });
      throw e;
    }
  }

  /**
   * One writer per worktree. The lock records the owning run, process and host. It is taken over only
   * for crash recovery: same run, same host, and the holding process is no longer alive. A live holder
   * (even of the same run, e.g. a second concurrent request) keeps the lock.
   */
  private async lock(lockPath: string, owner: string): Promise<void> {
    const me = JSON.stringify({ owner, pid: process.pid, host: hostname(), at: new Date().toISOString() });
    try {
      const fh = await open(lockPath, 'wx');
      await fh.writeFile(me);
      await fh.close();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const holder = JSON.parse(await readFile(lockPath, 'utf8').catch(() => '{}')) as LockHolder;
      const recoverable = holder.owner === owner && holder.host === hostname() && !processAlive(holder.pid);
      if (!recoverable)
        throw new FactoryError(
          'WORKSPACE_LOCKED',
          `workspace locked by ${holder.owner ?? 'unknown'} (pid ${holder.pid ?? '?'})`,
          {
            lockPath,
          },
        );
      await writeFile(lockPath, me); // the previous holder crashed: take over
    }
  }

  /** Release only a lock this process holds; never another execution's. */
  async release(ws: Pick<Workspace, 'lockPath'>): Promise<void> {
    const holder = JSON.parse(await readFile(ws.lockPath, 'utf8').catch(() => '{}')) as LockHolder;
    if (holder.pid === process.pid && holder.host === hostname()) await rm(ws.lockPath, { force: true });
  }

  /** All changes relative to the baseline, including uncommitted and untracked files. */
  async diff(ws: Workspace): Promise<WorkspaceDiff> {
    await git(ws.path, ['add', '--intent-to-add', '--all']);
    const nameStatus = (await git(ws.path, ['diff', '--name-status', '--no-renames', ws.baselineSha])).stdout;
    const patch = (await git(ws.path, ['diff', '--no-color', '--no-renames', ws.baselineSha])).stdout;
    const files: ChangedFile[] = nameStatus
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [code, ...rest] = l.split('\t');
        const status = code?.startsWith('A')
          ? 'added'
          : code?.startsWith('D')
            ? 'deleted'
            : code?.startsWith('R')
              ? 'renamed'
              : 'modified';
        return { path: rest.join('\t'), status } as ChangedFile;
      });
    const headSha = (await git(ws.path, ['rev-parse', 'HEAD'])).stdout.trim();
    return { files, patch, headSha };
  }

  /** Commit everything in the worktree as the factory (never as an agent). Returns the new HEAD or null if nothing changed. */
  async commit(ws: Workspace, message: string): Promise<string | null> {
    await git(ws.path, ['add', '--all']);
    const staged = await git(ws.path, ['diff', '--cached', '--quiet'], { allowFailure: true });
    if (staged.exitCode === 0) return null;
    await git(ws.path, [...FACTORY_AUTHOR, 'commit', '--no-verify', '-m', message]);
    return (await git(ws.path, ['rev-parse', 'HEAD'])).stdout.trim();
  }

  /**
   * Move the branch back to `sha` but keep the files as uncommitted changes. Used to drop a commit that
   * must not stay in history (e.g. one that introduced a secret) while the repair keeps working on it.
   */
  async uncommit(ws: Workspace, sha: string): Promise<void> {
    await git(ws.path, ['reset', '--mixed', '--quiet', sha]);
  }

  /** Paths changed (tracked or untracked, not ignored) relative to HEAD. */
  async dirtyPaths(ws: Pick<Workspace, 'path'>): Promise<string[]> {
    const out = (await git(ws.path, ['status', '--porcelain', '--untracked-files=all'])).stdout;
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => l.slice(3));
  }

  /**
   * Write a file of the factory's own into a worktree. The repository decides what is in there, so a
   * link anywhere on the way is refused: following it would write somewhere else on this machine.
   */
  async writeFile(ws: Pick<Workspace, 'path'>, path: string, content: string): Promise<void> {
    const parts = path.split('/');
    if (isAbsolute(path) || parts.some((p) => !p || p === '.' || p === '..' || p === '.git'))
      throw new FactoryError('POLICY_VIOLATION', `unsafe path ${path}`);
    let at = ws.path;
    for (const p of parts) {
      at = join(at, p);
      const s = await lstat(at).catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return null;
        throw e;
      });
      if (s?.isSymbolicLink())
        throw new FactoryError(
          'POLICY_VIOLATION',
          `${relative(ws.path, at)} is a symbolic link, so ${path} was not written`,
        );
    }
    await mkdir(dirname(at), { recursive: true });
    // Checked again by the system for the file itself, in the same step that opens it.
    const { O_WRONLY, O_CREAT, O_TRUNC, O_NOFOLLOW } = constants;
    const file = await open(at, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW, 0o644);
    try {
      await file.writeFile(content);
    } finally {
      await file.close();
    }
  }

  /** Discard uncommitted changes (e.g. after a rejected scope violation). Committed history is kept. */
  async resetToHead(ws: Pick<Workspace, 'path'>): Promise<void> {
    await git(ws.path, ['reset', '--hard', 'HEAD']);
    await git(ws.path, ['clean', '-fd']);
  }

  /** True when the target branch moved since the baseline (revalidation required before merge). */
  async baselineMoved(ws: Workspace, targetRef: string): Promise<boolean> {
    return (await this.resolveRef(ws.repoPath, targetRef)) !== ws.baselineSha;
  }

  /** Remove the worktree directory; the branch is kept for review/PR. */
  async cleanup(ws: Workspace): Promise<void> {
    await git(ws.repoPath, ['worktree', 'remove', '--force', ws.path], { allowFailure: true });
    await this.release(ws);
  }

  /** Remove a task's worktree by its recorded path, only if git knows it as a worktree of this repo. */
  async removeWorktree(repoPath: string, worktreePath: string): Promise<boolean> {
    const list = (await git(repoPath, ['worktree', 'list', '--porcelain'])).stdout;
    if (!list.split('\n').some((l) => l === `worktree ${worktreePath}`)) return false;
    await git(repoPath, ['worktree', 'remove', '--force', worktreePath]);
    return true;
  }

  /**
   * A detached, throwaway checkout of `ref` for read-only agent work (e.g. specification): agents see
   * committed content only, never the user's uncommitted files. Recreated fresh on every call, under
   * the same cross-process writer lock as task worktrees: while another live process holds it, this
   * throws WORKSPACE_LOCKED with `deferred: true` (the job waits instead of failing).
   */
  async snapshot(opts: {
    projectSlug: string;
    repoPath: string;
    ref: string;
    name: string;
    owner: string;
  }): Promise<Snapshot> {
    if (!SAFE_SEGMENT.test(opts.projectSlug) || !/^[A-Za-z0-9._-]{1,80}$/.test(opts.name))
      throw new FactoryError('VALIDATION_FAILED', `invalid snapshot name ${opts.name}`);
    const base = join(this.root, opts.projectSlug);
    const path = join(base, 'snapshots', opts.name);
    const lockPath = join(base, 'locks', `snapshot-${opts.name}.lock`);
    await mkdir(join(base, 'locks'), { recursive: true });
    try {
      await this.lock(lockPath, opts.owner);
    } catch (e) {
      if (e instanceof FactoryError && e.code === 'WORKSPACE_LOCKED')
        throw new FactoryError('WORKSPACE_LOCKED', e.message, { ...e.details, deferred: true });
      throw e;
    }
    try {
      await this.removeWorktree(opts.repoPath, path);
      await git(opts.repoPath, ['worktree', 'prune']);
      await mkdir(join(base, 'snapshots'), { recursive: true });
      const sha = (await git(opts.repoPath, ['rev-parse', '--verify', `${opts.ref}^{commit}`])).stdout.trim();
      await git(opts.repoPath, ['worktree', 'add', '--detach', path, sha]);
      return { path, sha, repoPath: opts.repoPath, lockPath };
    } catch (e) {
      await this.release({ lockPath });
      throw e;
    }
  }

  /** Remove a snapshot and release its lock (only if this process holds the lock). */
  async releaseSnapshot(s: Snapshot): Promise<void> {
    const holder = JSON.parse(await readFile(s.lockPath, 'utf8').catch(() => '{}')) as LockHolder;
    if (holder.pid !== process.pid || holder.host !== hostname()) return;
    await this.removeWorktree(s.repoPath, s.path).catch(() => false);
    await this.release(s);
  }

  /** Rename a branch out of the way (keeping its history) so the task can restart from the target. */
  async archiveBranch(repoPath: string, branch: string, archiveName: string): Promise<void> {
    await git(repoPath, ['check-ref-format', '--branch', archiveName]);
    await git(repoPath, ['branch', '-m', branch, archiveName]);
  }

  /** The worktree (if any) that has `branch` checked out, and whether it has uncommitted tracked changes. */
  async checkoutOf(repoPath: string, branch: string): Promise<{ path: string; clean: boolean } | null> {
    const list = (await git(repoPath, ['worktree', 'list', '--porcelain'])).stdout;
    let path: string | null = null;
    for (const line of list.split('\n')) {
      if (line.startsWith('worktree ')) path = line.slice('worktree '.length);
      else if (line === `branch refs/heads/${branch}` && path) {
        const dirty = (await git(path, ['status', '--porcelain', '--untracked-files=no'])).stdout.trim();
        return { path, clean: dirty === '' };
      }
    }
    return null;
  }

  async isAncestor(repoPath: string, ancestor: string, descendant: string): Promise<boolean> {
    return (
      (await git(repoPath, ['merge-base', '--is-ancestor', ancestor, descendant], { allowFailure: true }))
        .exitCode === 0
    );
  }

  /**
   * Integrate `headSha` into `targetBranch` without touching any human checkout:
   * fast-forward when the target has not moved, otherwise build a merge commit in a throwaway
   * detached worktree (returned so the caller can revalidate it before publishing).
   */
  async prepareIntegration(opts: {
    projectSlug: string;
    repoPath: string;
    targetBranch: string;
    headSha: string;
    taskKey: string;
    message: string;
  }): Promise<Integration> {
    const targetSha = await this.resolveRef(opts.repoPath, `refs/heads/${opts.targetBranch}`);
    if (await this.isAncestor(opts.repoPath, opts.headSha, targetSha))
      return { kind: 'already-merged', targetSha };
    if (await this.isAncestor(opts.repoPath, targetSha, opts.headSha))
      return { kind: 'fast-forward', targetSha, newSha: opts.headSha };
    const path = await this.checkoutForGates({ ...opts, sha: targetSha });
    const merged = await git(
      path,
      [...FACTORY_AUTHOR, 'merge', '--no-ff', '--no-verify', '-m', opts.message, opts.headSha],
      { allowFailure: true },
    );
    if (merged.exitCode !== 0) {
      const files = (
        await git(path, ['diff', '--name-only', '--diff-filter=U'], { allowFailure: true })
      ).stdout
        .split('\n')
        .filter(Boolean);
      await git(path, ['merge', '--abort'], { allowFailure: true });
      await this.removeWorktree(opts.repoPath, path);
      return {
        kind: 'conflict',
        targetSha,
        files,
        detail: (merged.stdout + merged.stderr).trim().slice(-2000),
      };
    }
    const newSha = (await git(path, ['rev-parse', 'HEAD'])).stdout.trim();
    return { kind: 'merge', targetSha, newSha, path };
  }

  /** Whether two commits hold exactly the same files. */
  async sameTree(repoPath: string, a: string, b: string): Promise<boolean> {
    const [x, y] = await Promise.all(
      [a, b].map(async (c) => (await git(repoPath, ['rev-parse', '--verify', `${c}^{tree}`])).stdout.trim()),
    );
    return x === y;
  }

  /**
   * What changed between two commits, or null when `from` is not part of the history of `to` (a branch
   * that started over). The format does not depend on the user's git configuration.
   */
  async changesBetween(repoPath: string, from: string, to: string): Promise<ChangesBetween | null> {
    if (!(await this.isAncestor(repoPath, from, to).catch(() => false))) return null;
    const diff = async (context: number) =>
      (
        await git(repoPath, [
          ...['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-renames'],
          ...['--src-prefix=a/', '--dst-prefix=b/', `--unified=${context}`, from, to],
        ])
      ).stdout;
    return { patch: await diff(3), exact: await diff(0) };
  }

  /** A throwaway checkout of a commit to run gates in; remove it with `removeWorktree`. */
  async checkoutForGates(opts: {
    projectSlug: string;
    repoPath: string;
    sha: string;
    taskKey: string;
  }): Promise<string> {
    if (!SAFE_SEGMENT.test(opts.projectSlug) || !SAFE_SEGMENT.test(opts.taskKey))
      throw new FactoryError('VALIDATION_FAILED', 'project slug and task key must be simple path segments');
    await git(opts.repoPath, ['worktree', 'prune']);
    const dir = join(this.root, opts.projectSlug, 'merges');
    await mkdir(dir, { recursive: true });
    const path = join(dir, `${opts.taskKey}-${Date.now().toString(36)}`);
    await git(opts.repoPath, ['worktree', 'add', '--detach', path, opts.sha]);
    return path;
  }

  /**
   * Move `targetBranch` from `expectedSha` to `newSha` (which must descend from it).
   * A checked-out target is fast-forwarded in place only when clean; otherwise the ref is
   * compare-and-swapped, so a concurrent move of the target is never overwritten.
   */
  async publish(opts: {
    repoPath: string;
    targetBranch: string;
    newSha: string;
    expectedSha: string;
  }): Promise<{ via: 'checkout-fast-forward' | 'update-ref'; checkout: string | null }> {
    const checkout = await this.checkoutOf(opts.repoPath, opts.targetBranch);
    if (checkout) {
      if (!checkout.clean)
        throw new FactoryError(
          'WORKSPACE_ERROR',
          `${opts.targetBranch} is checked out at ${checkout.path} with uncommitted changes; commit or stash them, then merge again`,
          { checkout: checkout.path },
        );
      const head = (await git(checkout.path, ['rev-parse', 'HEAD'])).stdout.trim();
      if (head !== opts.expectedSha)
        throw new FactoryError('WORKSPACE_ERROR', `${opts.targetBranch} moved during the merge; merge again`);
      await git(checkout.path, ['merge', '--ff-only', '--no-verify', opts.newSha]);
      return { via: 'checkout-fast-forward', checkout: checkout.path };
    }
    await git(opts.repoPath, [
      'update-ref',
      `refs/heads/${opts.targetBranch}`,
      opts.newSha,
      opts.expectedSha,
    ]);
    return { via: 'update-ref', checkout: null };
  }
}

interface LockHolder {
  owner?: string;
  pid?: number;
  host?: string;
}

/** Whether a process exists on this host (EPERM means it exists but belongs to someone else). */
function processAlive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export type Integration =
  | { kind: 'already-merged'; targetSha: string }
  | { kind: 'fast-forward'; targetSha: string; newSha: string }
  | { kind: 'merge'; targetSha: string; newSha: string; path: string }
  | { kind: 'conflict'; targetSha: string; files: string[]; detail: string };
export * from './pull-requests.js';
