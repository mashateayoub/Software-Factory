import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  acceptanceExpired,
  type AcceptedFinding,
  type CommandEvidence,
  type GateFinding,
  type GateResult,
  type ScanKind,
  type ScannerSeverity,
  type ScannerSetting,
} from '@factory/contracts';
import { readBlobs, readTree, type Tree, type TreeFile } from '@factory/code-index';
import { minimalEnv, redactSecrets, runProcess, tail } from '@factory/provider-sdk';

/*
 * Gate E scanners run by the factory itself (ADR 0018), not as project commands: the code under test
 * never chooses how it is scanned. Each compares the change with its baseline, so a project is never
 * blocked by problems it already had.
 */

export const OSV_IMAGE = process.env.FACTORY_OSV_IMAGE ?? 'ghcr.io/google/osv-scanner:v2.2.2';
export const SEMGREP_IMAGE = process.env.FACTORY_SEMGREP_IMAGE ?? 'semgrep/semgrep:1.135.0';
export const SEMGREP_RULES_URL = 'https://semgrep.dev/c/p/default';
const RULES_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Semgrep skips larger files; they are named in the result instead of being silently ignored. */
const MAX_SOURCE_BYTES = 1_000_000;

/** Two commits of one repository: what the change started from and what it produced. */
export interface ChangeRange {
  repoPath: string;
  base: string;
  head: string;
}

export interface ScanFinding {
  id: string;
  /** The package, file or image it is in. */
  subject: string;
  /** The files to change, when the subject is not one itself. */
  files?: string[];
  severity: ScannerSeverity;
  /** Where in the subject, without line numbers: tells two findings with the same id apart. */
  place?: string;
  /** Where and what, for a person and for the repairing agent. */
  detail: string;
}

export interface ScanOutcome {
  status: 'ok' | 'unavailable';
  /** Findings the change introduces (not present in the baseline). */
  introduced: ScanFinding[];
  /** Things the result does not cover. */
  notes: string[];
  /** Left out on purpose. Said in the result, without a warning. */
  remarks?: string[];
  reason?: string;
  evidence: CommandEvidence;
}

export interface ScanOptions {
  /** Scratch files are created here: a container started through a mounted socket must see the path too. */
  scratchRoot: string;
  docker?: string;
  signal?: AbortSignal;
}

const RANK: Record<ScannerSeverity, number> = { low: 0, medium: 1, high: 2, critical: 3 };

/** Copy committed files (never the working tree) into `<scratch>/<side>/<path>`. */
export async function materialize(
  repoPath: string,
  files: readonly TreeFile[],
  dir: string,
  transform: (text: string) => string = (t) => t,
): Promise<void> {
  const contents = await readBlobs(
    repoPath,
    files.map((f) => f.oid),
  );
  for (const f of files) {
    const to = join(dir, f.path);
    await mkdir(dirname(to), { recursive: true });
    await writeFile(to, transform(contents.get(f.oid)!));
  }
}

/** Never root, even when the factory is: these images have no unprivileged user we can name. */
export function scannerUser(): string {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  return uid !== undefined && gid !== undefined && uid !== 0 ? `${uid}:${gid}` : '65534:65534';
}

export async function withScratch<T>(opts: ScanOptions, fn: (dir: string) => Promise<T>): Promise<T> {
  await mkdir(opts.scratchRoot, { recursive: true });
  const dir = await mkdtemp(join(opts.scratchRoot, 'scan-'));
  try {
    await chmod(dir, 0o755);
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A read-only, unprivileged container that sees only the scratch directory. */
export function scanContainer(o: {
  docker: string;
  network: 'none' | 'bridge';
  memory: string;
  mounts: Array<[source: string, target: string]>;
  /** Writable directories, e.g. a vulnerability database kept between runs. */
  writable?: Array<[source: string, target: string]>;
  env?: Record<string, string>;
  workdir: string;
  image: string;
  args: string[];
}): string[] {
  return [
    o.docker,
    'run',
    '--rm',
    '--network',
    o.network,
    '--user',
    scannerUser(),
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--read-only',
    '--tmpfs',
    '/tmp',
    '--memory',
    o.memory,
    '--pids-limit',
    '512',
    '--label',
    'software-factory=scanner',
    ...Object.entries(o.env ?? {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    ...o.mounts.flatMap(([s, t]) => ['--mount', `type=bind,source=${s},target=${t},readonly`]),
    ...(o.writable ?? []).flatMap(([s, t]) => ['--mount', `type=bind,source=${s},target=${t}`]),
    '-w',
    o.workdir,
    o.image,
    ...o.args,
  ];
}

export const emptyEvidence = (name: string, stdoutTail = ''): CommandEvidence => ({
  name,
  argv: [],
  exitCode: 0,
  durationMs: 0,
  timedOut: false,
  stdoutTail,
  stderrTail: '',
});

export const unavailable = (name: string, reason: string, evidence?: CommandEvidence): ScanOutcome => ({
  status: 'unavailable',
  introduced: [],
  notes: [],
  reason: redactSecrets(reason.trim().slice(-400)) || 'no output',
  evidence: evidence ?? {
    ...emptyEvidence(name),
    exitCode: null,
    stderrTail: redactSecrets(tail(reason, 1000)),
  },
});

// ---------- dependencies (OSV-Scanner) ----------

const LOCKFILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'poetry.lock',
  'Pipfile.lock',
  'uv.lock',
  'pdm.lock',
  'go.mod',
  'Cargo.lock',
  'Gemfile.lock',
  'composer.lock',
  'gradle.lockfile',
  'pom.xml',
  'packages.lock.json',
  'mix.lock',
  'pubspec.lock',
]);
export const isLockfile = (path: string) => {
  const name = basename(path);
  return (
    !path.split('/').includes('node_modules') &&
    (LOCKFILES.has(name) || /^[\w.-]*requirements[\w.-]*\.txt$/.test(name))
  );
};
/** Manifests that name dependencies without fixing their versions, and the lockfiles that do. */
const MANIFESTS: Record<string, RegExp> = {
  'package.json': /^(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock)$/,
  'pyproject.toml': /^(poetry\.lock|uv\.lock|pdm\.lock)$/,
  Pipfile: /^Pipfile\.lock$/,
  'Cargo.toml': /^Cargo\.lock$/,
  Gemfile: /^Gemfile\.lock$/,
  'composer.json': /^composer\.lock$/,
};

interface OsvReport {
  results?: Array<{
    source?: { path?: string };
    packages?: Array<{
      package?: { name?: string; version?: string; ecosystem?: string };
      groups?: Array<{ ids?: string[]; aliases?: string[]; max_severity?: string }>;
    }>;
  }>;
}

/** CVSS score to severity. Unrated advisories count as high, and known-malicious packages as critical. */
export function osvSeverity(ids: readonly string[], score: string | undefined): ScannerSeverity {
  if (ids.some((i) => i.startsWith('MAL-'))) return 'critical';
  const n = Number(score);
  if (!score || !Number.isFinite(n) || n <= 0) return 'high';
  return n >= 9 ? 'critical' : n >= 7 ? 'high' : n >= 4 ? 'medium' : 'low';
}

/** Vulnerabilities in `head` whose package and advisory are not already in `base`. */
export function introducedVulnerabilities(report: OsvReport): ScanFinding[] {
  const known = new Set<string>();
  const head = new Map<string, ScanFinding>();
  for (const r of report.results ?? []) {
    const [, side, path] = /^\/scan\/(base|head)\/(.*)$/.exec(r.source?.path ?? '') ?? [];
    if (!side) continue;
    for (const p of r.packages ?? [])
      for (const g of p.groups ?? []) {
        const ids = [...new Set([...(g.ids ?? []), ...(g.aliases ?? [])])].sort();
        const where = `${p.package?.ecosystem}/${p.package?.name}`;
        // Any shared id means the same problem, whatever the database calls it today.
        if (side === 'base') for (const id of ids) known.add(`${where} ${id}`);
        else {
          const severity = osvSeverity(ids, g.max_severity);
          const cve = ids.find((i) => i.startsWith('CVE-'));
          const id = g.ids?.[0] ?? ids[0] ?? 'unknown';
          head.set(`${where} ${ids.join(' ')}`, {
            id,
            subject: p.package?.name ?? path ?? 'unknown',
            place: p.package?.ecosystem ?? '',
            severity,
            detail: `${p.package?.name} ${p.package?.version} has ${id}${cve && cve !== id ? ` (${cve})` : ''}, ${severity}${g.max_severity ? ` ${g.max_severity}` : ''}, in ${path}`,
          });
        }
      }
  }
  return [...head.entries()]
    .filter(([key]) => {
      const [where, ...ids] = key.split(' ');
      return !ids.some((id) => known.has(`${where} ${id}`));
    })
    .map(([, f]) => f);
}

/**
 * Known vulnerabilities in the dependency versions a change adds. Only lockfiles are given to the
 * container, which needs the network: package names and versions are sent to api.osv.dev.
 */
export async function scanDependencies(range: ChangeRange, opts: ScanOptions): Promise<ScanOutcome> {
  const name = 'dependency-scan';
  let base: Tree;
  let head: Tree;
  try {
    [base, head] = await Promise.all([
      readTree(range.repoPath, range.base),
      readTree(range.repoPath, range.head),
    ]);
  } catch (e) {
    return unavailable(name, (e as Error).message);
  }
  const changed = (path: string) => base.get(path)?.oid !== head.get(path)?.oid;
  const notes = [...head.keys()]
    .filter((path) => {
      const lock = MANIFESTS[basename(path)];
      if (!lock || !changed(path) || path.split('/').includes('node_modules')) return false;
      // A workspace member is covered by a lockfile in any parent folder.
      for (let d = dirname(path); ; d = dirname(d)) {
        const prefix = d === '.' ? '' : `${d}/`;
        if ([...head.keys()].some((f) => f.startsWith(prefix) && lock.test(f.slice(prefix.length))))
          return false;
        if (d === '.') return true;
      }
    })
    .map((path) => `${path} changed but has no lockfile, so its dependency versions were not checked`);
  const locks = (t: Tree) => [...t.values()].filter((f) => isLockfile(f.path));
  if (!locks(head).some((f) => changed(f.path)))
    return {
      status: 'ok',
      introduced: [],
      notes,
      evidence: emptyEvidence(name, 'no lockfile changed: nothing to scan'),
    };
  return withScratch(opts, async (dir) => {
    await materialize(range.repoPath, locks(base), join(dir, 'base'));
    await materialize(range.repoPath, locks(head), join(dir, 'head'));
    // An explicit empty configuration: an osv-scanner.toml in the repository could hide a finding.
    await writeFile(join(dir, 'osv.toml'), '');
    const argv = scanContainer({
      docker: opts.docker ?? 'docker',
      network: 'bridge',
      memory: '1g',
      mounts: [[dir, '/scan']],
      workdir: '/tmp',
      image: OSV_IMAGE,
      args: [
        ...['scan', 'source', '--recursive', '--no-ignore', '--no-resolve'],
        ...['--config', '/scan/osv.toml', '--format', 'json', '/scan'],
      ],
    });
    const r = await runProcess(argv, {
      env: minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG']),
      timeoutMs: 300_000,
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    const evidence: CommandEvidence = {
      name,
      argv: argv.slice(1),
      exitCode: r.exitCode,
      durationMs: r.durationMs,
      timedOut: r.timedOut,
      stdoutTail: '',
      stderrTail: redactSecrets(tail(r.stderr, 1000)),
    };
    // 0 = nothing found, 1 = vulnerabilities found. Everything else, including "nothing could be read"
    // although there are lockfiles, means the scan did not happen.
    if (r.exitCode !== 0 && r.exitCode !== 1)
      return unavailable(name, r.timedOut ? 'timed out' : r.stderr || 'docker not reachable', evidence);
    let introduced: ScanFinding[];
    try {
      const report = JSON.parse(r.stdout) as OsvReport;
      if (!Array.isArray(report.results)) throw new Error('no results');
      introduced = introducedVulnerabilities(report);
    } catch {
      return unavailable(name, r.stderr || 'no scanner report', evidence);
    }
    const unread = /(?:error|failed)[^\n]*(?:extract|pars)[^\n]*/i.exec(r.stderr)?.[0];
    if (unread) return unavailable(name, unread, evidence);
    evidence.stdoutTail = introduced.map((f) => f.detail).join('\n');
    return { status: 'ok', introduced, notes, evidence };
  });
}

// ---------- static analysis (Semgrep) ----------

interface SemgrepReport {
  results?: Array<{
    check_id: string;
    path: string;
    start: { line: number; col: number };
    /** `col` is just after the last matched character. */
    end: { line: number; col: number };
    extra: { message?: string; severity?: string; metadata?: { category?: string } };
  }>;
  errors?: Array<{ level?: string; path?: string; message?: string }>;
}

const SEMGREP_SEVERITY: Record<string, ScannerSeverity> = {
  CRITICAL: 'critical',
  ERROR: 'high',
  HIGH: 'high',
  WARNING: 'medium',
  MEDIUM: 'medium',
  INFO: 'low',
  LOW: 'low',
};

/**
 * Security findings in `head` beyond those in `base`. Matched by rule and code text rather than by
 * file and line, so moving code or renaming a file does not make an old problem look new.
 */
export function introducedCodeFindings(
  report: SemgrepReport,
  source: (path: string) => string | undefined,
): ScanFinding[] {
  const rows = (report.results ?? [])
    .filter((r) => r.extra.metadata?.category === 'security')
    .map((r) => {
      const [, side, path] = /^(?:\.\/)?(base|head)\/(.*)$/.exec(r.path) ?? [];
      // Only the matched text: an edit elsewhere on the same line is not a new problem.
      const lines = (source(r.path.replace(/^\.\//, '')) ?? '')
        .split('\n')
        .slice(r.start.line - 1, r.end.line);
      const last = lines.length - 1;
      const code = lines
        .map((l, n) => l.slice(n === 0 ? r.start.col - 1 : 0, n === last ? r.end.col - 1 : undefined).trim())
        .join('\n');
      return { r, side, path, key: `${r.check_id}\0${code}` };
    });
  const known = new Map<string, number>();
  for (const x of rows) if (x.side === 'base') known.set(x.key, (known.get(x.key) ?? 0) + 1);
  const out: ScanFinding[] = [];
  for (const x of rows) {
    if (x.side !== 'head') continue;
    const left = known.get(x.key) ?? 0;
    if (left > 0) {
      known.set(x.key, left - 1);
      continue;
    }
    const id = x.r.check_id.split('.').pop() ?? x.r.check_id;
    const severity = SEMGREP_SEVERITY[x.r.extra.severity ?? ''] ?? 'high';
    const message = (x.r.extra.message ?? '').replace(/\s+/g, ' ').slice(0, 300);
    out.push({
      id,
      subject: x.path!,
      place: x.key,
      severity,
      detail: `${id}, ${severity}, at ${x.path}:${x.r.start.line}: ${message}`,
    });
  }
  return out;
}

/** Semgrep serves the pack as JSON or as YAML depending on the client; both are valid configurations. */
function isRulePack(text: string): boolean {
  if (text.startsWith('rules:')) return true;
  try {
    const rules = (JSON.parse(text) as { rules?: unknown }).rules;
    return Array.isArray(rules) && rules.length > 0;
  } catch {
    return false;
  }
}

/** The rule pack, cached for a day. A stale copy is used when the download fails, and says so. */
export async function semgrepRules(
  cacheDir: string,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<{ dir: string; sha256: string; stale: boolean }> {
  const dir = join(cacheDir, 'semgrep-rules');
  const file = join(dir, 'default.yml');
  const cached = await stat(file).catch(() => null);
  let stale = false;
  if (!cached || now - cached.mtimeMs > RULES_MAX_AGE_MS) {
    try {
      const res = await fetcher(SEMGREP_RULES_URL, { signal: AbortSignal.timeout(60_000) });
      const text = await res.text();
      if (!res.ok || !isRulePack(text)) throw new Error(`unexpected answer (HTTP ${res.status})`);
      await mkdir(dir, { recursive: true });
      // Write then rename: a scan running now never sees half a file.
      const tmp = `${file}.${process.pid}.${now}.tmp`;
      await writeFile(tmp, text, { mode: 0o644 });
      await rename(tmp, file);
    } catch (e) {
      if (!cached) throw new Error(`could not download the Semgrep rules: ${(e as Error).message}`);
      stale = true;
    }
  }
  return {
    dir,
    sha256: createHash('sha256')
      .update(await readFile(file))
      .digest('hex'),
    stale,
  };
}

/** Tests legitimately contain unsafe-looking code. Everything else is scanned, vendored code included. */
const SEMGREP_IGNORE = ['test/', 'tests/', '__tests__/', '*.test.*', '*.spec.*', ''].join('\n');

/**
 * Unsafe patterns in the files a change touches. Source code is only ever in a container without a
 * network; the rules are downloaded separately.
 */
export async function scanCode(
  range: ChangeRange,
  opts: ScanOptions & { cacheDir: string; fetcher?: typeof fetch },
): Promise<ScanOutcome> {
  const name = 'code-scan';
  try {
    const [base, head] = await Promise.all([
      readTree(range.repoPath, range.base),
      readTree(range.repoPath, range.head),
    ]);
    const differs = (f: TreeFile) => base.get(f.path)?.oid !== head.get(f.path)?.oid;
    // A .semgrepignore in the change could hide the change from the scan, so it is never copied.
    const pick = (t: Tree) =>
      [...t.values()].filter((f) => differs(f) && basename(f.path) !== '.semgrepignore');
    const large = pick(head).filter((f) => f.size > MAX_SOURCE_BYTES);
    const small = (f: TreeFile) => f.size <= MAX_SOURCE_BYTES;
    const notes = large.map((f) => `${f.path} is larger than 1 MB and was not scanned`);
    if (!pick(head).some(small))
      return {
        status: 'ok',
        introduced: [],
        notes,
        evidence: emptyEvidence(name, 'no source file to scan'),
      };
    const rules = await semgrepRules(opts.cacheDir, opts.fetcher);
    if (rules.stale) notes.push('the rules could not be refreshed, so an older copy was used');
    return await withScratch(opts, async (dir) => {
      await materialize(range.repoPath, pick(base).filter(small), join(dir, 'base'));
      await materialize(range.repoPath, pick(head).filter(small), join(dir, 'head'));
      await writeFile(join(dir, '.semgrepignore'), SEMGREP_IGNORE);
      const argv = scanContainer({
        docker: opts.docker ?? 'docker',
        network: 'none',
        memory: '2g',
        mounts: [
          [dir, '/scan'],
          [rules.dir, '/rules'],
        ],
        env: { HOME: '/tmp' },
        workdir: '/scan',
        image: SEMGREP_IMAGE,
        args: [
          ...['semgrep', 'scan', '--config', '/rules/default.yml', '--metrics', 'off'],
          // `nosemgrep` comments are ignored too: an agent must not be able to silence its own finding.
          ...['--disable-version-check', '--disable-nosem', '--no-git-ignore', '--json', '--quiet', '.'],
        ],
      });
      const r = await runProcess(argv, {
        env: minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG']),
        timeoutMs: 600_000,
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      const evidence: CommandEvidence = {
        name,
        argv: argv.slice(1),
        exitCode: r.exitCode,
        durationMs: r.durationMs,
        timedOut: r.timedOut,
        stdoutTail: '',
        stderrTail: redactSecrets(tail(r.stderr, 1000)),
      };
      if (r.exitCode !== 0)
        return unavailable(
          name,
          r.timedOut ? 'timed out' : r.stderr || r.stdout.slice(0, 400) || 'docker not reachable',
          evidence,
        );
      let report: SemgrepReport;
      try {
        report = JSON.parse(r.stdout) as SemgrepReport;
        if (!Array.isArray(report.results)) throw new Error('no results');
      } catch {
        return unavailable(name, r.stderr || 'no scanner report', evidence);
      }
      const sources = new Map<string, string>();
      for (const p of new Set(report.results!.map((x) => x.path.replace(/^\.\//, ''))))
        sources.set(p, await readFile(join(dir, p), 'utf8'));
      const introduced = introducedCodeFindings(report, (p) => sources.get(p));
      const partial = new Set(
        (report.errors ?? [])
          .map((e) => /^(?:\.\/)?head\/(.*)$/.exec(e.path ?? '')?.[1])
          .filter((p): p is string => Boolean(p)),
      );
      notes.push(...[...partial].map((p) => `${p} could only be partly analysed`));
      evidence.stdoutTail = redactSecrets(
        [`rules sha256 ${rules.sha256}`, ...introduced.map((f) => f.detail)].join('\n').slice(0, 6000),
      );
      return { status: 'ok', introduced, notes, evidence };
    });
  } catch (e) {
    return unavailable(name, (e as Error).message);
  }
}

const MAX_LISTED = 10;

const LABELS: Record<ScanKind, string> = {
  dependencies: 'dependency scan',
  staticAnalysis: 'code scan',
  infrastructure: 'infrastructure scan',
};

/** Each finding with a name of its own. The second of two equal ones has another name than the first. */
function identified(scan: ScanKind, findings: readonly ScanFinding[]): GateFinding[] {
  const times = new Map<string, number>();
  return findings.map((f) => {
    const key = JSON.stringify([scan, f.id, f.subject, f.place ?? '']);
    const n = (times.get(key) ?? 0) + 1;
    times.set(key, n);
    return {
      scan,
      fingerprint: createHash('sha256').update(`${key}#${n}`).digest('hex').slice(0, 16),
      id: f.id,
      subject: f.subject,
      severity: f.severity,
      detail: redactSecrets(f.detail).slice(0, 2_000),
    };
  });
}

const list = (items: readonly string[]) =>
  `${items.slice(0, MAX_LISTED).join('; ')}${items.length > MAX_LISTED ? `; and ${items.length - MAX_LISTED} more` : ''}`;

/**
 * Turn a scan into a gate E result according to the project's setting. A finding a person accepted does
 * not block until its date has passed; it is named with the reason wherever the result is shown.
 */
export function scannerGate(
  scan: ScanKind,
  setting: ScannerSetting,
  outcome: ScanOutcome,
  accepted: readonly AcceptedFinding[] = [],
  now = new Date(),
): GateResult {
  const label = LABELS[scan];
  const block = setting.mode === 'block';
  if (outcome.status === 'unavailable')
    return {
      gate: 'E',
      status: block ? 'FAILED' : 'WARNING',
      summary: `security — ${label} did not run: ${outcome.reason}`,
      blocking: block,
      ...(block ? { unavailable: true } : {}),
      evidence: [outcome.evidence],
    };
  const serious = identified(scan, outcome.introduced).filter(
    (f) => RANK[f.severity] >= RANK[setting.minSeverity],
  );
  const minor = outcome.introduced.length - serious.length;
  // The date that holds longest, if a person accepted the same finding twice.
  const decisions = new Map(
    [...accepted]
      .sort((a, b) => a.accepted.until.localeCompare(b.accepted.until))
      .map((a) => [a.fingerprint, a] as const),
  );
  const open: GateFinding[] = [];
  const lived: string[] = [];
  const expired: string[] = [];
  for (const f of serious) {
    const a = decisions.get(f.fingerprint);
    if (a && !acceptanceExpired(a, now))
      lived.push(
        `${f.detail} — accepted by ${a.accepted.by} until ${a.accepted.until}: ${a.accepted.reason}`,
      );
    else {
      open.push(f);
      if (a) expired.push(`the acceptance of ${f.id} in ${f.subject} ended on ${a.accepted.until}`);
    }
  }
  const parts = [
    open.length
      ? `${open.length} new finding${open.length === 1 ? '' : 's'}: ${list(open.map((f) => f.detail))}`
      : `nothing new at ${setting.minSeverity} or above${lived.length ? ' that was not accepted' : ''}`,
    ...expired.slice(0, MAX_LISTED),
    // All of them, always: an accepted finding must never be hidden in "and 3 more".
    ...(lived.length ? [`${lived.length} accepted: ${lived.join('; ')}`] : []),
    ...(minor ? [`${minor} below ${setting.minSeverity}`] : []),
    ...outcome.notes.slice(0, MAX_LISTED),
    ...(outcome.remarks ?? []).slice(0, MAX_LISTED),
  ];
  const warn = open.length || lived.length || outcome.notes.length;
  return {
    gate: 'E',
    status: block && open.length ? 'FAILED' : warn ? 'WARNING' : 'PASSED',
    summary: redactSecrets(`security — ${label}: ${parts.join('; ')}`),
    blocking: block && open.length > 0,
    evidence: [outcome.evidence],
    ...(open.length ? { findings: open.slice(0, 200) } : {}),
  };
}
