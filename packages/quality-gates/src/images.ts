import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import { minimalEnv, redactSecrets, runProcess, tail } from '@factory/provider-sdk';

/** An image a repository defines, and how it is built. */
export interface ImageBuild {
  /** How findings name it: the same in every commit. */
  subject: string;
  dockerfile: string;
  /** Folders to try, in this order. Only Compose says which one it is. */
  contexts: string[];
  target?: string;
  /** From a Compose file, and not only from the Dockerfile. */
  composed: boolean;
  args: Record<string, string>;
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** The value with its defaults filled in; null when it depends on the environment. */
function literal(v: unknown): string | null {
  if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') return null;
  const text = String(v).replace(/\$\{\w+:?-([^}$]*)\}/g, '$1');
  return text.includes('$') ? null : text;
}

/** A path in the repository, or null when it leads out of it. */
function inside(...parts: string[]): string | null {
  const p = posix.normalize(posix.join(...parts)).replace(/\/$/, '');
  return p === '..' || p.startsWith('../') || p.startsWith('/') ? null : p;
}

const isFolder = (files: ReadonlySet<string>, dir: string) =>
  dir === '.' || [...files].some((f) => f.startsWith(`${dir}/`));

/**
 * The images the Compose files of a commit build. `skipped` names the ones that cannot be built from the
 * repository alone, with their Dockerfile when it is known. `files` are the regular files of the commit:
 * a folder or a Dockerfile that is a link is not among them, so a build never reads outside it.
 */
export function composeBuilds(
  compose: ReadonlyArray<{ path: string; docs: readonly unknown[] }>,
  files: ReadonlySet<string>,
): { builds: ImageBuild[]; skipped: Array<{ why: string; dockerfile?: string }> } {
  const builds: ImageBuild[] = [];
  const skipped: Array<{ why: string; dockerfile?: string }> = [];
  for (const { path, docs } of compose)
    for (const doc of docs)
      for (const [service, raw] of Object.entries(obj(obj(doc).services))) {
        const { build } = obj(raw);
        if (build === undefined || build === null) continue;
        const b = typeof build === 'string' ? { context: build } : obj(build);
        const skip = (why: string, dockerfile?: string) =>
          skipped.push({
            why: `the image of ${service} in ${path} was not built: ${why}`,
            ...(dockerfile ? { dockerfile } : {}),
          });
        const context = literal(b.context ?? '.');
        if (context === null) {
          skip('its folder depends on the environment');
          continue;
        }
        const dir = /^\w+:\/\/|^git@/.test(context) ? null : inside(dirname(path), context);
        if (dir === null || !isFolder(files, dir)) {
          skip('its folder is not in the repository');
          continue;
        }
        if (b.dockerfile_inline !== undefined) {
          skip('its Dockerfile is part of the Compose file');
          continue;
        }
        const name = literal(b.dockerfile ?? 'Dockerfile');
        const dockerfile = name === null ? null : inside(dir, name);
        if (dockerfile === null || !files.has(dockerfile)) {
          skip('its Dockerfile is not in the repository');
          continue;
        }
        const needs = ['secrets', 'ssh', 'additional_contexts'].filter((k) => b[k] !== undefined);
        if (needs.length) {
          skip(`it needs ${needs.join(' and ')}`, dockerfile);
          continue;
        }
        const target = b.target === undefined ? undefined : literal(b.target);
        if (target === null) {
          skip('its target depends on the environment', dockerfile);
          continue;
        }
        const given = Array.isArray(b.args)
          ? b.args.map((a): [string, unknown] => {
              const [k = '', ...v] = String(a).split('=');
              return [k, v.length ? v.join('=') : null];
            })
          : Object.entries(obj(b.args));
        const args = Object.fromEntries(
          given.flatMap(([k, v]) => {
            const value = literal(v);
            return /^\w+$/.test(k) && value !== null ? [[k, value]] : [];
          }),
        );
        builds.push({
          subject: `the image of ${service} (${path})`,
          dockerfile,
          contexts: [dir],
          composed: true,
          ...(target === undefined ? {} : { target }),
          args,
        });
      }
  return { builds, skipped };
}

/** A Dockerfile no Compose file builds: its own folder is the usual context, then the repository. */
export const plainBuild = (dockerfile: string): ImageBuild => ({
  subject: `the image of ${dockerfile}`,
  dockerfile,
  contexts: [...new Set([posix.dirname(dockerfile), '.'])],
  composed: false,
  args: {},
});

export interface BuildOptions {
  docker?: string;
  signal?: AbortSignal;
}

const BUILD_TIMEOUT_MS = 15 * 60_000;
const env = () => minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG']);

async function dockerRun(args: string[], opts: BuildOptions, timeoutMs: number) {
  const r = await runProcess([opts.docker ?? 'docker', ...args], {
    env: env(),
    timeoutMs,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  if (r.cancelled) throw new Error('cancelled');
  return r;
}

/** The files of a commit, links and modes included, without a checkout to clean up. */
export async function exportCommit(repoPath: string, sha: string, to: string): Promise<void> {
  const dir = resolve(to); // git runs in the repository
  await mkdir(dir, { recursive: true });
  const index = `${dir}.index`;
  for (const args of [
    ['read-tree', sha],
    ['checkout-index', '--all', '--force', `--prefix=${dir}/`],
  ]) {
    const r = await runProcess(['git', '-C', repoPath, ...args], {
      env: { ...minimalEnv(), GIT_INDEX_FILE: index },
      timeoutMs: 300_000,
    });
    if (r.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.trim().slice(-300)}`);
  }
}

/** The network or a registry failed, not what the Dockerfile says. */
const OUTAGE =
  /dial tcp|i\/o timeout|too ?many ?requests|TLS handshake|no such host|network is unreachable|connection (?:refused|reset)|temporary failure in name resolution|EAI_AGAIN|ECONNRE|ETIMEDOUT|cannot connect to the docker daemon/i;

export type Built = { tar: string } | { failed: string } | { unavailable: string };

/**
 * Build an image from an exported commit and save it as a file for the scanner. Nothing of the host is
 * given to the build but the committed files: no secrets, no SSH agent, no further rights. `--pull` takes
 * every base image from its registry, so a build cannot start from an image that only this host has.
 */
export async function buildImage(
  b: ImageBuild,
  o: BuildOptions & { root: string; tag: string; tar: string },
): Promise<Built> {
  let output = '';
  try {
    for (const context of b.contexts) {
      const r = await dockerRun(
        [
          ...['build', '--pull', '--progress', 'plain', '--label', 'software-factory=scanner'],
          ...['--tag', o.tag, '--file', join(o.root, b.dockerfile)],
          ...(b.target === undefined ? [] : ['--target', b.target]),
          ...Object.entries(b.args).flatMap(([k, v]) => ['--build-arg', `${k}=${v}`]),
          join(o.root, context),
        ],
        o,
        BUILD_TIMEOUT_MS,
      );
      if (r.exitCode === 0) {
        const saved = await dockerRun(['save', '--output', o.tar, o.tag], o, BUILD_TIMEOUT_MS);
        if (saved.exitCode !== 0) return { unavailable: `could not be saved: ${tail(saved.stderr, 300)}` };
        await chmod(o.tar, 0o644); // docker makes it private, and the scanner is another user
        return { tar: o.tar };
      }
      const text = redactSecrets(tail(`${r.stdout}\n${r.stderr}`.replaceAll(o.root, ''), 1_200)).trim();
      if (r.spawnFailed || OUTAGE.test(r.stderr))
        return { unavailable: text.slice(-400) || 'docker not reachable' };
      if (r.timedOut) return { failed: `the build took longer than ${BUILD_TIMEOUT_MS / 60_000} minutes` };
      // The first context is the usual one, so its error says the most.
      output ||= text;
    }
    return { failed: output };
  } finally {
    await runProcess([o.docker ?? 'docker', 'image', 'rm', '--force', o.tag], {
      env: env(),
      timeoutMs: 60_000,
    });
  }
}

/** Why images cannot be built here at all, or null. An empty image needs no network and no base. */
export async function cannotBuild(dir: string, tag: string, o: BuildOptions): Promise<string | null> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'Dockerfile'), 'FROM scratch\nLABEL software-factory=scanner\n');
  const r = await dockerRun(['build', '--tag', tag, dir], o, 120_000);
  await runProcess([o.docker ?? 'docker', 'image', 'rm', '--force', tag], { env: env(), timeoutMs: 60_000 });
  return r.exitCode === 0 ? null : redactSecrets(tail(r.stderr, 400)).trim() || 'docker not reachable';
}
