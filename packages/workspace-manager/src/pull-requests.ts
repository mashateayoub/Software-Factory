import { tmpdir } from 'node:os';
import { FactoryError, MAX_MATERIAL_CHARS } from '@factory/contracts';
import { minimalEnv, redactSecrets, runProcess } from '@factory/provider-sdk';

/**
 * Variables git and gh need to find the user's existing login (ssh agent, gh config / token).
 * Values are passed through to the child process only; the factory never reads or logs them.
 */
const HOST_ENV = ['SSH_AUTH_SOCK', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_HOST', 'GIT_SSH_COMMAND'];
const NON_INTERACTIVE = {
  GIT_TERMINAL_PROMPT: '0',
  GH_PROMPT_DISABLED: '1',
  NO_COLOR: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
};

export interface PullRequest {
  number: number;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  mergeCommit: string | null;
  /** Commit at the head of the PR on the host (may differ from what was pushed if someone pushed later). */
  headSha: string | null;
}

export interface PullRequestCheck {
  name: string;
  state: 'pending' | 'success' | 'failure';
  url: string | null;
}

/** Code-host operations the factory needs for pull-request integration. */
export interface PullRequestHost {
  /** Open PR for `head` (if any), so a crashed creation is never duplicated. */
  findOpen(repoPath: string, head: string): Promise<PullRequest | null>;
  create(opts: {
    repoPath: string;
    base: string;
    head: string;
    title: string;
    body: string;
    draft: boolean;
  }): Promise<PullRequest>;
  view(repoPath: string, number: number): Promise<PullRequest>;
  checks(repoPath: string, number: number): Promise<PullRequestCheck[]>;
  /** The end of a failed check's log; null when the host does not offer it. */
  failureLog(repoPath: string, check: PullRequestCheck): Promise<string | null>;
}

/** Push exactly `sha` to `refs/heads/<branch>` on `remote` (never forced). */
export async function pushBranch(opts: {
  repoPath: string;
  remote: string;
  sha: string;
  branch: string;
  timeoutMs?: number;
}): Promise<void> {
  const r = await runProcess(
    ['git', 'push', '--porcelain', opts.remote, `${opts.sha}:refs/heads/${opts.branch}`],
    {
      cwd: opts.repoPath,
      env: minimalEnv(['GIT_CONFIG_NOSYSTEM', ...HOST_ENV], NON_INTERACTIVE),
      timeoutMs: opts.timeoutMs ?? 120_000,
    },
  );
  if (r.exitCode !== 0)
    throw new FactoryError(
      r.timedOut ? 'PROVIDER_UNAVAILABLE' : 'WORKSPACE_ERROR',
      `git push to ${opts.remote} failed: ${redactSecrets((r.stderr || r.stdout).trim()).slice(-1000)}`,
      { remote: opts.remote, branch: opts.branch },
    );
}

/** Publish one annotated tag. Never forced: a tag that already exists there with other content is an error. */
export async function pushTag(opts: { repoPath: string; remote: string; tag: string }): Promise<void> {
  const r = await runProcess(
    ['git', 'push', '--porcelain', opts.remote, `refs/tags/${opts.tag}:refs/tags/${opts.tag}`],
    {
      cwd: opts.repoPath,
      env: minimalEnv(['GIT_CONFIG_NOSYSTEM', ...HOST_ENV], NON_INTERACTIVE),
      timeoutMs: 120_000,
    },
  );
  if (r.exitCode !== 0)
    throw new FactoryError(
      'WORKSPACE_ERROR',
      `git push of ${opts.tag} to ${opts.remote} failed: ${redactSecrets((r.stderr || r.stdout).trim()).slice(-1000)}`,
    );
}

/** The object a tag names on the remote, or null when the remote does not have it. Throws when unknown. */
export async function remoteTag(opts: {
  repoPath: string;
  remote: string;
  tag: string;
}): Promise<string | null> {
  const ref = `refs/tags/${opts.tag}`;
  const r = await runProcess(['git', 'ls-remote', '--tags', opts.remote, ref], {
    cwd: opts.repoPath,
    env: minimalEnv(['GIT_CONFIG_NOSYSTEM', ...HOST_ENV], NON_INTERACTIVE),
    timeoutMs: 60_000,
  });
  if (r.exitCode !== 0)
    throw new FactoryError('WORKSPACE_ERROR', `${opts.remote} could not be asked for ${opts.tag}`);
  const line = r.stdout.split('\n').find((l) => l.endsWith(`\t${ref}`));
  return line ? line.split('\t')[0]! : null;
}

/** Fetch `branch` from `remote` (read-only for local refs) and return the remote head. */
export async function fetchBranch(opts: {
  repoPath: string;
  remote: string;
  branch: string;
  timeoutMs?: number;
}): Promise<string> {
  const env = minimalEnv(['GIT_CONFIG_NOSYSTEM', ...HOST_ENV], NON_INTERACTIVE);
  const r = await runProcess(
    ['git', 'fetch', '--no-tags', '--quiet', opts.remote, `refs/heads/${opts.branch}`],
    {
      cwd: opts.repoPath,
      env,
      timeoutMs: opts.timeoutMs ?? 120_000,
    },
  );
  if (r.exitCode !== 0)
    throw new FactoryError(
      'WORKSPACE_ERROR',
      `git fetch from ${opts.remote} failed: ${redactSecrets((r.stderr || r.stdout).trim()).slice(-500)}`,
    );
  const head = await runProcess(['git', 'rev-parse', '--verify', 'FETCH_HEAD^{commit}'], {
    cwd: opts.repoPath,
    env,
    timeoutMs: 30_000,
  });
  return head.stdout.trim();
}

const PR_FIELDS = 'number,url,state,mergeCommit,headRefOid';

function toPullRequest(v: unknown): PullRequest {
  const o = v as {
    number?: unknown;
    url?: unknown;
    state?: unknown;
    mergeCommit?: { oid?: unknown } | null;
    headRefOid?: unknown;
  };
  if (typeof o.number !== 'number' || typeof o.url !== 'string' || typeof o.state !== 'string')
    throw new FactoryError('PROVIDER_INVALID_OUTPUT', 'unexpected gh output for a pull request');
  const state = o.state.toUpperCase();
  if (state !== 'OPEN' && state !== 'CLOSED' && state !== 'MERGED')
    throw new FactoryError('PROVIDER_INVALID_OUTPUT', `unknown pull request state ${o.state}`);
  return {
    number: o.number,
    url: o.url,
    state,
    mergeCommit: typeof o.mergeCommit?.oid === 'string' ? o.mergeCommit.oid : null,
    headSha: typeof o.headRefOid === 'string' ? o.headRefOid : null,
  };
}

/** PullRequestHost backed by the official GitHub CLI, using the user's existing `gh auth` login. */
export class GhCliPullRequestHost implements PullRequestHost {
  constructor(private readonly opts: { ghPath?: string; timeoutMs?: number } = {}) {}

  private async gh(repoPath: string, args: string[], input?: string) {
    const r = await runProcess([this.opts.ghPath ?? 'gh', ...args], {
      cwd: repoPath,
      env: minimalEnv(HOST_ENV, NON_INTERACTIVE),
      timeoutMs: this.opts.timeoutMs ?? 60_000,
      ...(input !== undefined ? { input } : {}),
    });
    if (r.exitCode !== 0)
      throw new FactoryError(
        r.spawnFailed ? 'PROVIDER_UNAVAILABLE' : 'WORKSPACE_ERROR',
        `gh ${args.slice(0, 2).join(' ')} failed: ${redactSecrets((r.stderr || r.stdout).trim()).slice(-1000)}`,
      );
    return r.stdout;
  }

  /** A GitHub issue as text, read with the user's own login. Names of people are left out. */
  async readIssue(url: string): Promise<{ title: string; content: string; origin: string }> {
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+$/.test(url))
      throw new FactoryError('VALIDATION_FAILED', `not a GitHub issue address: ${url}`);
    const o = JSON.parse(
      await this.gh(tmpdir(), ['issue', 'view', url, '--json', 'title,body,comments']),
    ) as { title?: unknown; body?: unknown; comments?: Array<{ body?: unknown }> };
    if (typeof o.title !== 'string')
      throw new FactoryError('PROVIDER_INVALID_OUTPUT', 'unexpected gh output for an issue');
    const text = [
      `# ${o.title}`,
      String(o.body ?? ''),
      ...(o.comments ?? []).map((c, i) => `## Comment ${i + 1}\n\n${String(c.body ?? '')}`),
    ].join('\n\n');
    return {
      title: o.title.slice(0, 200),
      content:
        text.length > MAX_MATERIAL_CHARS
          ? `${text.slice(0, MAX_MATERIAL_CHARS - 40)}\n\n(shortened by the factory)`
          : text,
      origin: url,
    };
  }

  async findOpen(repoPath: string, head: string): Promise<PullRequest | null> {
    const out = await this.gh(repoPath, [
      'pr',
      'list',
      '--head',
      head,
      '--state',
      'open',
      '--json',
      PR_FIELDS,
    ]);
    const list = JSON.parse(out || '[]') as unknown[];
    return list.length ? toPullRequest(list[0]) : null;
  }

  async create(opts: {
    repoPath: string;
    base: string;
    head: string;
    title: string;
    body: string;
    draft: boolean;
  }): Promise<PullRequest> {
    await this.gh(
      opts.repoPath,
      [
        'pr',
        'create',
        '--base',
        opts.base,
        '--head',
        opts.head,
        '--title',
        opts.title,
        '--body-file',
        '-',
        ...(opts.draft ? ['--draft'] : []),
      ],
      opts.body,
    );
    const created = await this.findOpen(opts.repoPath, opts.head);
    if (!created)
      throw new FactoryError('WORKSPACE_ERROR', `gh reported success but no open PR for ${opts.head}`);
    return created;
  }

  async checks(repoPath: string, number: number): Promise<PullRequestCheck[]> {
    // `gh pr checks` exits with an error when a check failed or none exists: read them from the PR instead.
    const out = JSON.parse(
      await this.gh(repoPath, ['pr', 'view', String(number), '--json', 'statusCheckRollup']),
    ) as { statusCheckRollup?: Array<Record<string, string | null>> };
    // A re-run check appears again: the last one counts.
    const byName = new Map<string, PullRequestCheck>();
    for (const c of out.statusCheckRollup ?? []) {
      const name = c.name ?? c.context;
      if (!name) continue;
      // Check runs have status and conclusion; commit statuses only a state.
      const verdict = (c.conclusion || c.state || '').toUpperCase();
      const done =
        c.status === undefined ? verdict !== 'PENDING' && verdict !== 'EXPECTED' : c.status === 'COMPLETED';
      byName.set(name, {
        name,
        state: !done ? 'pending' : /^(?:SUCCESS|NEUTRAL|SKIPPED)$/.test(verdict) ? 'success' : 'failure',
        url: c.detailsUrl ?? c.targetUrl ?? null,
      });
    }
    return [...byName.values()];
  }

  async failureLog(repoPath: string, check: PullRequestCheck): Promise<string | null> {
    const job = /\/actions\/runs\/\d+\/job\/(\d+)/.exec(check.url ?? '')?.[1];
    if (!job) return null;
    const log = await this.gh(repoPath, ['run', 'view', '--job', job, '--log-failed']).catch(() => null);
    return log ? redactSecrets(log).slice(-8_000) : null;
  }

  async view(repoPath: string, number: number): Promise<PullRequest> {
    return toPullRequest(
      JSON.parse(await this.gh(repoPath, ['pr', 'view', String(number), '--json', PR_FIELDS])),
    );
  }
}
