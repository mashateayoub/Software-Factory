import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, readdir, rm, statfs } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { FACTORY_SCOPE, FactoryError } from '@factory/contracts';
import { TERMINAL_STATES } from '@factory/domain';
import { git } from '@factory/workspace-manager';
import { makeEvent, type EventBus } from './events.js';
import type { FactoryStore, ProjectRecord } from './store.js';

export interface HousekeepingDeps {
  store: FactoryStore;
  bus: EventBus;
  workspaceRoot: string;
  artifactRoot: string;
  /** Ages from which finished work may be removed. */
  defaults: CleanupLimits;
}
export interface CleanupLimits {
  workspaceDays: number;
  artifactDays: number;
}
export const DEFAULT_CLEANUP: CleanupLimits = { workspaceDays: 14, artifactDays: 90 };

export interface CleanupItem {
  kind: 'workspace' | 'artifacts' | 'scratch';
  path: string;
  bytes: number;
  what: string;
  /** For a workspace: the repository it belongs to. */
  repoPath?: string;
}
export interface CleanupPlan {
  limits: CleanupLimits;
  items: CleanupItem[];
  /** Old enough, but kept, with the reason. */
  kept: Array<{ path: string; what: string; reason: string }>;
  bytes: number;
  /** Names exactly these items: only a plan someone has seen can be carried out. */
  token: string;
}

const DAY = 24 * 3600_000;
/** Factory scratch folders below the artifact root. Nothing in them is evidence. */
const SCRATCH = ['_maintenance', '_intake'];

/** Bytes on disk below a path. Links are counted as links, never followed. */
async function size(path: string): Promise<number> {
  const s = await lstat(path).catch(() => null);
  if (!s) return 0;
  if (!s.isDirectory()) return s.size;
  let total = 0;
  for (const name of await readdir(path).catch(() => [])) total += await size(join(path, name));
  return total;
}
const folders = async (path: string) =>
  (await readdir(path, { withFileTypes: true }).catch(() => []))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

/**
 * Removing what finished work left behind (#80). Only folders of completed or cancelled work are ever
 * considered; a branch, a database record and a file nobody committed are never removed.
 */
export class Housekeeping {
  constructor(private readonly deps: HousekeepingDeps) {}

  async usage() {
    const [workspaces, artifacts, disk] = await Promise.all([
      size(this.deps.workspaceRoot),
      size(this.deps.artifactRoot),
      statfs(this.deps.artifactRoot).catch(() => null),
    ]);
    return {
      workspaces,
      artifacts,
      free: disk ? disk.bavail * disk.bsize : null,
      limits: this.deps.defaults,
    };
  }

  /** What a cleanup would remove now. Changes nothing. */
  async plan(limits: Partial<CleanupLimits> = {}, now = Date.now()): Promise<CleanupPlan> {
    const l = { ...this.deps.defaults, ...limits };
    const items: CleanupItem[] = [];
    const kept: CleanupPlan['kept'] = [];
    const old = (iso: string, days: number) => now - Date.parse(iso) >= days * DAY;
    for (const p of await this.deps.store.listProjects()) {
      const ns = `${p.slug}-${p.id.slice(0, 8)}`;
      const tasks = new Map((await this.deps.store.listTasks({ projectId: p.id })).map((t) => [t.key, t]));
      const worktrees = join(this.deps.workspaceRoot, ns, 'worktrees');
      for (const key of await folders(worktrees)) {
        const path = join(worktrees, key);
        const t = tasks.get(key);
        const what = `${p.name} ${key}`;
        if (!t) {
          kept.push({ path, what, reason: 'no task is known for it' });
          continue;
        }
        if (!TERMINAL_STATES.has(t.state) || !old(t.updatedAt, l.workspaceDays)) continue;
        const reason = await this.unsafe(p, path, join(this.deps.workspaceRoot, ns, 'locks', `${key}.lock`));
        if (reason) kept.push({ path, what, reason });
        else
          items.push({ kind: 'workspace', path, what, repoPath: p.repositoryPath, bytes: await size(path) });
      }
      const artifacts = join(this.deps.artifactRoot, ns);
      for (const key of await folders(artifacts)) {
        const t = tasks.get(key);
        if (!t || !TERMINAL_STATES.has(t.state) || !old(t.updatedAt, l.artifactDays)) continue;
        const path = join(artifacts, key);
        items.push({ kind: 'artifacts', path, what: `${p.name} ${key} logs`, bytes: await size(path) });
      }
    }
    for (const name of SCRATCH)
      for (const child of await folders(join(this.deps.artifactRoot, name))) {
        const path = join(this.deps.artifactRoot, name, child);
        const s = await lstat(path).catch(() => null);
        if (s && now - s.mtimeMs >= DAY)
          items.push({ kind: 'scratch', path, what: 'temporary files', bytes: await size(path) });
      }
    return {
      limits: l,
      items,
      kept,
      bytes: items.reduce((n, i) => n + i.bytes, 0),
      token: createHash('sha256')
        .update(items.map((i) => `${i.kind}\0${i.path}`).join('\n'))
        .digest('hex')
        .slice(0, 16),
    };
  }

  /** Why a finished task's worktree must stay, or null. When in doubt it stays. */
  private async unsafe(p: ProjectRecord, path: string, lock: string): Promise<string | null> {
    if (await readFile(lock, 'utf8').catch(() => null)) return 'it is locked by a run';
    const list = await git(p.repositoryPath, ['worktree', 'list', '--porcelain'], {
      allowFailure: true,
    }).catch(() => null);
    if (list?.exitCode !== 0) return 'its repository cannot be read';
    if (!list.stdout.split('\n').includes(`worktree ${path}`)) return 'git does not know it as a worktree';
    const status = await git(path, ['status', '--porcelain', '--untracked-files=all'], {
      allowFailure: true,
    }).catch(() => null);
    if (status?.exitCode !== 0) return 'its state cannot be read, so it may hold work';
    return status.stdout.trim() ? 'it has uncommitted changes' : null;
  }

  /** Carry out a plan that was shown. When anything changed since, nothing is removed. */
  async clean(
    input: { token: string } & Partial<CleanupLimits>,
    actor: string,
    now = Date.now(),
  ): Promise<{ removed: CleanupItem[]; failed: Array<{ path: string; reason: string }>; bytes: number }> {
    const { token, ...limits } = input;
    const plan = await this.plan(limits, now);
    if (plan.token !== token)
      throw new FactoryError('INVALID_TRANSITION', 'something changed since the preview: look at it again');
    const removed: CleanupItem[] = [];
    const failed: Array<{ path: string; reason: string }> = [];
    for (const i of plan.items)
      try {
        if (i.kind === 'workspace') {
          // Without --force: git itself refuses when something uncommitted appeared meanwhile.
          await git(i.repoPath!, ['worktree', 'remove', i.path]);
        } else {
          if (!i.path.startsWith(this.deps.artifactRoot + sep))
            throw new Error('outside the artifact folder');
          await rm(i.path, { recursive: true, force: true });
        }
        removed.push(i);
      } catch (e) {
        failed.push({ path: i.path, reason: (e as Error).message });
      }
    const bytes = removed.reduce((n, i) => n + i.bytes, 0);
    if (plan.items.length) {
      const e = makeEvent(
        'housekeeping.cleaned',
        { projectId: FACTORY_SCOPE, correlationId: randomUUID() },
        actor,
        { limits: plan.limits, bytes, removed: removed.map((i) => i.path), failed },
      );
      await this.deps.store.appendAudit(e);
      this.deps.bus.publish(e);
    }
    return { removed, failed, bytes };
  }
}
