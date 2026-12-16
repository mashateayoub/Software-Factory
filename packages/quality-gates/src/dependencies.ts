import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { readBlobs, readTree } from '@factory/code-index';
import { FactoryError, type OutdatedPackage, type PackageUpdate } from '@factory/contracts';
import { minimalEnv, redactSecrets, runProcess, tail } from '@factory/provider-sdk';
import { scanContainer, withScratch, type ScanOptions } from './scanners.js';

/*
 * Dependency updates for npm projects with a package-lock.json (ADR 0024). The factory changes the
 * manifests and lets npm write the lockfile in a container: no package code runs (--ignore-scripts,
 * --package-lock-only), and only manifests are given to it. Package names go to registry.npmjs.org, and
 * release notes are read from the public GitHub API.
 */

const REGISTRY = 'https://registry.npmjs.org';
const MAX_NOTES = 30_000;

type Version = [number, number, number];
export const parseVersion = (v: string): Version | null => {
  const m = /^[v=^~]*(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  if (!x || !y) return 0;
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

interface Manifest {
  path: string;
  text: string;
  dependencies: Map<string, string>;
}
interface NpmProject {
  manifests: Manifest[];
  lock: { text: string; versions: Map<string, string[]> };
}

const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies'];

function lockVersions(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const packages = (JSON.parse(text) as { packages?: Record<string, { version?: string; link?: boolean }> })
    .packages;
  if (!packages) throw new FactoryError('VALIDATION_FAILED', 'the package-lock.json has an old format');
  for (const [path, p] of Object.entries(packages)) {
    const name = path.split('node_modules/').at(-1)!;
    if (path.includes('node_modules/') && p.version && !p.link)
      out.set(name, [...(out.get(name) ?? []), p.version]);
  }
  return out;
}

/** The npm manifests of a commit. Never `.npmrc`: it can hold a token. */
export async function readNpmProject(repoPath: string, sha: string): Promise<NpmProject> {
  const tree = await readTree(repoPath, sha);
  const lockFile = tree.get('package-lock.json');
  if (!lockFile)
    throw new FactoryError(
      'VALIDATION_FAILED',
      'dependency updates need a package-lock.json at the top of the repository (npm)',
    );
  const files = [...tree.values()].filter((f) => /^(?:(?!.*node_modules\/).*\/)?package\.json$/.test(f.path));
  const contents = await readBlobs(
    repoPath,
    [lockFile, ...files].map((f) => f.oid),
  );
  const manifests = files.map((f): Manifest => {
    const text = contents.get(f.oid)!;
    let json: Record<string, Record<string, string> | undefined> = {};
    try {
      json = JSON.parse(text) as typeof json;
    } catch {
      /* a broken manifest declares nothing */
    }
    return {
      path: f.path,
      text,
      dependencies: new Map(SECTIONS.flatMap((s) => Object.entries(json[s] ?? {}))),
    };
  });
  const text = contents.get(lockFile.oid)!;
  return { manifests, lock: { text, versions: lockVersions(text) } };
}

/** Packages released together: one scope, or a name and its types. */
export const updateGroup = (name: string) => {
  const types = /^@types\/(.+)$/.exec(name);
  if (types) return types[1]!.replace(/^(.+)__(.+)$/, '@$1');
  return name.startsWith('@') ? name.split('/')[0]! : name;
};

type Fetch = typeof fetch;
async function getJson(fetcher: Fetch, url: string): Promise<unknown> {
  const res = await fetcher(url, {
    headers: { accept: 'application/json', 'user-agent': 'software-factory' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
const inRegistry = (name: string, version: string) => `${REGISTRY}/${name.replace('/', '%2f')}/${version}`;

/** Direct dependencies with a newer version. Those that cannot be looked up are named. */
export async function outdatedPackages(
  project: NpmProject,
  fetcher: Fetch = fetch,
): Promise<{ packages: OutdatedPackage[]; notes: string[] }> {
  const names = [...new Set(project.manifests.flatMap((m) => [...m.dependencies.keys()]))].filter((n) =>
    project.lock.versions.has(n),
  );
  const packages: OutdatedPackage[] = [];
  const notes: string[] = [];
  const queue = [...names].sort();
  const worker = async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      const current = project.lock.versions.get(name)![0]!;
      try {
        const latest = ((await getJson(fetcher, inRegistry(name, 'latest'))) as { version?: string }).version;
        const [a, b] = [parseVersion(current), latest ? parseVersion(latest) : null];
        if (!a || !b) notes.push(`${name} ${current} was not compared (latest: ${latest ?? 'unknown'})`);
        else if (compareVersions(latest!, current) > 0)
          packages.push({
            name,
            current,
            latest: latest!,
            kind: a[0] !== b[0] ? 'major' : a[1] !== b[1] ? 'minor' : 'patch',
            group: updateGroup(name),
          });
      } catch (e) {
        notes.push(`${name} could not be looked up: ${(e as Error).message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return {
    packages: packages.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name)),
    notes: notes.sort(),
  };
}

/** Where the managed sections declare a package: the position of each value, quotes included. */
function declarations(text: string, name: string): Array<{ at: number; end: number; range: string }> {
  const out: Array<{ at: number; end: number; range: string }> = [];
  const path: string[] = []; // the key each open object or list belongs to
  let key = '';
  let value = false; // after a colon
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:,]/g)) {
    const t = m[0];
    if (t === '{' || t === '[') {
      path.push(key);
      key = '';
      value = false;
    } else if (t === '}' || t === ']') path.pop();
    else if (t === ':') value = true;
    else if (t === ',') value = false;
    else if (!value) key = JSON.parse(t) as string;
    else if (path.length === 2 && SECTIONS.includes(path[1]!) && key === name)
      out.push({ at: m.index, end: m.index + t.length, range: JSON.parse(t) as string });
  }
  return out;
}

/**
 * Change the declared versions in place, so the rest of the file keeps its formatting. Only in the managed
 * sections: a peer range is a promise to those who use this package, and not part of an update.
 */
export function editManifest(m: Manifest, updates: readonly PackageUpdate[], exact = false): string {
  let text = m.text;
  for (const u of updates) {
    const range = m.dependencies.get(u.name);
    if (range === undefined) continue;
    if (!/^[\^~]?\d+\.\d+\.\d+$/.test(range))
      throw new FactoryError(
        'VALIDATION_FAILED',
        `${u.name} is declared as "${range}" in ${m.path}; update it by hand`,
      );
    const prefix = exact ? '' : /^[\^~]?/.exec(range)![0];
    for (const d of declarations(text, u.name).reverse())
      if (d.range === range) text = `${text.slice(0, d.at)}"${prefix}${u.to}"${text.slice(d.end)}`;
  }
  return text;
}

/** npm on a folder of manifests. It resolves versions and writes the lockfile; no package code runs. */
async function runNpm(work: string, args: string[], opts: ScanOptions & { image: string }) {
  const r = await runProcess(
    scanContainer({
      docker: opts.docker ?? 'docker',
      network: 'bridge',
      memory: '2g',
      mounts: [],
      writable: [[work, '/project']],
      env: { HOME: '/tmp' },
      workdir: '/project',
      image: opts.image,
      args: ['npm', ...args, '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'],
    }),
    {
      env: minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG']),
      timeoutMs: 300_000,
      ...(opts.signal ? { signal: opts.signal } : {}),
    },
  );
  if (r.exitCode !== 0)
    throw new FactoryError(
      'VALIDATION_FAILED',
      `npm could not resolve this: ${redactSecrets(tail(r.stderr || r.stdout, 1500))}`,
    );
}

/** The first lockfile of a new project. */
export async function writeLockfile(
  manifest: string,
  opts: ScanOptions & { image: string },
): Promise<string> {
  return withScratch(opts, async (dir) => {
    await writeFile(join(dir, 'package.json'), manifest);
    await runNpm(dir, ['install'], opts);
    return readFile(join(dir, 'package-lock.json'), 'utf8');
  });
}

/**
 * The lockfile for changed manifests, starting from the current one so that what was already resolved
 * stays as it is. Agents work without network and cannot do this themselves; without it `npm ci` refuses
 * every change that adds a dependency. Returns null when npm keeps the lockfile as it is.
 */
export async function refreshLockfile(
  files: ReadonlyArray<{ path: string; content: string }>,
  lock: string,
  opts: ScanOptions & { image: string },
): Promise<string | null> {
  return withScratch(opts, async (dir) => {
    for (const f of [...files, { path: 'package-lock.json', content: lock }]) {
      await mkdir(dirname(join(dir, f.path)), { recursive: true });
      await writeFile(join(dir, f.path), f.content);
    }
    await runNpm(dir, ['install'], opts);
    const next = await readFile(join(dir, 'package-lock.json'), 'utf8');
    return next === lock ? null : next;
  });
}

export interface UpdatedFiles {
  files: Array<{ path: string; content: string }>;
  from: Record<string, string>;
  /** What npm installed: the version asked for, or a later one for a package only others depend on. */
  to: Record<string, string>;
}

/** New manifests and lockfile for the given versions. Nothing in the repository is touched. */
export async function updatePackages(
  project: NpmProject,
  updates: readonly PackageUpdate[],
  opts: ScanOptions & { image: string },
): Promise<UpdatedFiles> {
  const direct = (n: string) => project.manifests.some((m) => m.dependencies.has(n));
  const from: Record<string, string> = {};
  for (const u of updates) {
    const current = project.lock.versions.get(u.name);
    if (!current)
      throw new FactoryError('VALIDATION_FAILED', `${u.name} is not a dependency of this project`);
    if (current.every((v) => compareVersions(u.to, v) <= 0))
      throw new FactoryError('VALIDATION_FAILED', `${u.name} is already at ${current[0]}`);
    from[u.name] = current.join(', ');
  }
  const indirect = updates.filter((u) => !direct(u.name)).map((u) => u.name);
  return withScratch(opts, async (dir) => {
    const work = join(dir, 'project');
    const edited = project.manifests.map((m) => ({
      path: m.path,
      content: editManifest(m, updates),
      old: m.text,
    }));
    for (const f of [...edited, { path: 'package-lock.json', content: project.lock.text }]) {
      await mkdir(dirname(join(work, f.path)), { recursive: true });
      await writeFile(join(work, f.path), f.content);
    }
    const npm = (args: string[]) => runNpm(work, args, opts);
    if (indirect.length < updates.length) {
      // A range like ^1.1.0 lets npm take any later version. So the exact one is resolved first; then the
      // range is put back, and npm keeps what the lockfile says.
      for (const m of project.manifests) await writeFile(join(work, m.path), editManifest(m, updates, true));
      await npm(['install']);
      for (const f of edited) await writeFile(join(work, f.path), f.content);
      await npm(['install']);
    }
    if (indirect.length) await npm(['update', ...indirect]);
    const lock = await readFile(join(work, 'package-lock.json'), 'utf8');
    const now = lockVersions(lock);
    const to: Record<string, string> = {};
    for (const u of updates) {
      const versions = now.get(u.name) ?? [];
      if (direct(u.name)) {
        if (!versions.includes(u.to))
          throw new FactoryError(
            'VALIDATION_FAILED',
            `npm did not install ${u.name} ${u.to}, but ${versions.join(', ') || 'nothing'}`,
          );
        to[u.name] = u.to;
        continue;
      }
      const behind = versions.filter((v) => compareVersions(v, u.to) < 0);
      if (behind.length || !versions.length)
        throw new FactoryError(
          'VALIDATION_FAILED',
          `${u.name} stays at ${behind.join(', ')}: another package needs that version. Update that package first`,
        );
      to[u.name] = [...versions].sort(compareVersions).at(-1)!;
    }
    return {
      from,
      to,
      files: [
        ...edited.filter((f) => f.content !== f.old).map(({ path, content }) => ({ path, content })),
        ...(lock !== project.lock.text ? [{ path: 'package-lock.json', content: lock }] : []),
      ],
    };
  });
}

/** What the authors say changed between two versions. Text from outside: never trusted. */
export async function releaseNotes(
  name: string,
  from: string,
  to: string,
  fetcher: Fetch = fetch,
): Promise<{ text: string; origin: string } | null> {
  try {
    const meta = (await getJson(fetcher, inRegistry(name, to))) as { repository?: string | { url?: string } };
    const url = typeof meta.repository === 'string' ? meta.repository : (meta.repository?.url ?? '');
    const repo = /(?:github\.com[/:]|^github:|^)([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/#].*)?$/.exec(url)?.[1];
    if (!repo) return null;
    const releases = (await getJson(
      fetcher,
      `https://api.github.com/repos/${repo}/releases?per_page=100`,
    )) as Array<{ tag_name?: string; body?: string | null }>;
    const first = from.split(', ')[0]!;
    const notes = releases.flatMap((r) => {
      const tag = r.tag_name ?? '';
      const version = /(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
      const owner = /^(.+?)[@-]v?\d+\.\d+\.\d+$/.exec(tag)?.[1];
      // In a repository with several packages the tag names the package.
      if (!version || (owner && owner !== name && owner !== name.split('/').at(-1))) return [];
      return compareVersions(version, first) > 0 && compareVersions(version, to) <= 0
        ? [`## ${tag}\n\n${(r.body ?? '').trim() || '(no text)'}`]
        : [];
    });
    if (!notes.length) return null;
    const text = notes.join('\n\n');
    return {
      text: text.length > MAX_NOTES ? `${text.slice(0, MAX_NOTES)}\n\n(shortened)` : text,
      origin: `https://github.com/${repo}/releases`,
    };
  } catch {
    return null;
  }
}
