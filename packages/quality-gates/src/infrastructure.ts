import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseAllDocuments } from 'yaml';
import { readBlobs, readTree, type Tree, type TreeFile } from '@factory/code-index';
import type { CommandEvidence, ScannerSeverity } from '@factory/contracts';
import { minimalEnv, redactSecrets, runProcess, tail } from '@factory/provider-sdk';
import {
  emptyEvidence,
  isLockfile,
  materialize,
  scanContainer,
  unavailable,
  withScratch,
  type ChangeRange,
  type ScanFinding,
  type ScanOptions,
  type ScanOutcome,
} from './scanners.js';

export const TRIVY_IMAGE = process.env.FACTORY_TRIVY_IMAGE ?? 'aquasec/trivy:0.67.2';
/** Images scanned for one change. A scan of a whole commit has its own limit. */
const MAX_IMAGES = 5;
const NAME = 'infrastructure-scan';

const isDockerfile = (p: string) =>
  /^(?:Dockerfile|Containerfile)(?:\.[\w.-]+)?$|\.Dockerfile$/i.test(basename(p));
const isCompose = (p: string) => /^(?:docker-)?compose[\w.-]*\.ya?ml$/i.test(basename(p));
const isYaml = (p: string) => /\.ya?ml$/i.test(p);
export const isInfrastructure = (p: string) =>
  !p.split('/').includes('node_modules') &&
  (isDockerfile(p) || isCompose(p) || /\.tf(?:vars)?$/.test(p) || isYaml(p));

interface Located extends ScanFinding {
  /** Same problem, wherever it is: compared between the baseline and the change. */
  key: string;
}

const docs = (text: string): unknown[] => {
  try {
    return parseAllDocuments(text, { logLevel: 'silent' }).map((d) => d.toJS() as unknown);
  } catch {
    return [];
  }
};
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Trivy does not read Compose files: the settings that hand a container control of its host. */
export function composeFindings(path: string, text: string): Located[] {
  const out: Located[] = [];
  for (const doc of docs(text))
    for (const [name, raw] of Object.entries(obj(obj(doc).services))) {
      const s = obj(raw);
      const found = (id: string, severity: ScannerSeverity, what: string) =>
        out.push({
          id,
          subject: path,
          severity,
          key: `${id}\0${name}`,
          detail: `${id}, ${severity}: service ${name} ${what}, in ${path}`,
        });
      if (s.privileged === true) found('compose-privileged', 'critical', 'runs privileged');
      for (const k of ['network_mode', 'pid', 'ipc', 'userns_mode'])
        if (s[k] === 'host') found(`compose-host-${k.replace('_mode', '')}`, 'high', `uses the host's ${k}`);
      for (const c of Array.isArray(s.cap_add) ? s.cap_add : [])
        if (/^(?:CAP_)?(?:ALL|SYS_ADMIN|SYS_PTRACE|SYS_MODULE|NET_ADMIN)$/i.test(String(c)))
          found('compose-capability', 'high', `adds the capability ${String(c)}`);
      for (const v of Array.isArray(s.volumes) ? s.volumes : []) {
        const source = typeof v === 'string' ? v.split(':')[0]! : String(obj(v).source ?? '');
        if (/docker\.sock$/.test(source))
          found('compose-docker-socket', 'critical', 'mounts the Docker socket (control of the host)');
        else if (source === '/' || /^\/(?:etc|root|proc|sys|boot)(?:\/|$)/.test(source))
          found('compose-host-path', 'high', `mounts ${source} of the host`);
      }
    }
  return out;
}

/**
 * Folders and files next to the Compose file that a service can write to. They belong to one release:
 * what a service saves there is not seen by the next one.
 */
export function composeWritablePaths(text: string): Array<{ service: string; source: string }> {
  return docs(text).flatMap((doc) =>
    Object.entries(obj(obj(doc).services)).flatMap(([service, raw]) => {
      const { volumes } = obj(raw);
      return (Array.isArray(volumes) ? volumes : []).flatMap((v: unknown) => {
        if (typeof v === 'string') {
          const [source = '', , mode = ''] = v.split(':');
          const readOnly = mode.split(',').includes('ro');
          return /^\.{1,2}(?:\/|$)/.test(source) && !readOnly ? [{ service, source }] : [];
        }
        const { type, source, read_only: readOnly } = obj(v);
        return type === 'bind' && typeof source === 'string' && !/^[/~$]/.test(source) && readOnly !== true
          ? [{ service, source }]
          : [];
      });
    }),
  );
}

/** Images a file runs or builds on. `unresolved` ones use a build argument and cannot be known. */
export function imageReferences(path: string, text: string): { images: string[]; unresolved: string[] } {
  const all = new Set<string>();
  if (isDockerfile(path)) {
    const stages = new Set<string>();
    const args = new Map<string, string>();
    for (const line of text.replace(/\\\r?\n/g, ' ').split('\n')) {
      const arg = /^\s*ARG\s+(\w+)=(\S+)/i.exec(line);
      if (arg) args.set(arg[1]!, arg[2]!.replace(/^["']|["']$/g, ''));
      const from = /^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
      if (!from) continue;
      const image = from[1]!.replace(
        /\$\{?(\w+)(?::-([^}]*))?\}?/g,
        (m, k: string, d?: string) => args.get(k) ?? d ?? m,
      );
      if (image !== 'scratch' && !stages.has(image.toLowerCase())) all.add(image);
      if (from[2]) stages.add(from[2].toLowerCase());
    }
  } else if (isYaml(path)) {
    const visit = (v: unknown, inService: boolean): void => {
      if (Array.isArray(v)) v.forEach((x) => visit(x, inService));
      else
        for (const [k, x] of Object.entries(obj(v)))
          if (k === 'image' && typeof x === 'string' && inService) all.add(x);
          else visit(x, inService || /^(?:services|containers|initContainers)$/.test(k));
    };
    docs(text).forEach((d) => visit(d, false));
  }
  return {
    images: [...all].filter((i) => !i.includes('$')),
    unresolved: [...all].filter((i) => i.includes('$')),
  };
}
/** The image without its tag or digest, to find what a changed image replaces. */
const repository = (image: string) => image.replace(/@.*$/, '').replace(/:[^/:]*$/, '');

interface TrivyReport {
  Results?: Array<{
    Target: string;
    Misconfigurations?: Array<{
      ID: string;
      Title: string;
      Message: string;
      Severity: string;
      CauseMetadata?: { StartLine?: number };
    }>;
    Vulnerabilities?: Array<{
      VulnerabilityID: string;
      PkgName: string;
      InstalledVersion: string;
      Severity: string;
      FixedVersion?: string;
    }>;
  }>;
}
const severity = (s: string): ScannerSeverity =>
  (({ CRITICAL: 'critical', HIGH: 'high', MEDIUM: 'medium', LOW: 'low' })[s] as ScannerSeverity) ?? 'high';

/** Findings in `head` beyond those in `base`, counting repeats. */
function introduced(base: readonly Located[], head: readonly Located[]): ScanFinding[] {
  const left = new Map<string, number>();
  for (const f of base) left.set(f.key, (left.get(f.key) ?? 0) + 1);
  return head
    .filter((f) => {
      const n = left.get(f.key) ?? 0;
      left.set(f.key, n - 1);
      return n <= 0;
    })
    .map(({ id, subject, severity, detail }) => ({ id, subject, severity, detail }));
}

/**
 * Unsafe settings in infrastructure files, and known vulnerabilities in images a change starts to use.
 * The settings are checked without a network. The image scan has a network and sees only image names;
 * it reads the image from its registry and never runs it.
 */
export async function scanInfrastructure(
  range: ChangeRange,
  opts: ScanOptions & { cacheDir: string; maxImages?: number },
): Promise<ScanOutcome> {
  const limit = opts.maxImages ?? MAX_IMAGES;
  const trivy = async (o: {
    network: 'none' | 'bridge';
    mounts: Array<[string, string]>;
    writable?: Array<[string, string]>;
    args: string[];
  }) => {
    const argv = scanContainer({
      docker: opts.docker ?? 'docker',
      memory: '2g',
      env: { HOME: '/tmp' },
      workdir: '/tmp',
      image: TRIVY_IMAGE,
      ...o,
    });
    const r = await runProcess(argv, {
      env: minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG']),
      timeoutMs: 900_000, // the first run downloads the vulnerability database
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    const evidence: CommandEvidence = {
      name: NAME,
      argv: argv.slice(1),
      exitCode: r.exitCode,
      durationMs: r.durationMs,
      timedOut: r.timedOut,
      stdoutTail: '',
      stderrTail: redactSecrets(tail(r.stderr, 1000)),
    };
    let report: TrivyReport | null = null;
    if (r.exitCode === 0)
      try {
        report = JSON.parse(r.stdout) as TrivyReport;
        if (!('SchemaVersion' in report)) report = null;
      } catch {
        report = null;
      }
    return { report, evidence, reason: r.timedOut ? 'timed out' : r.stderr || 'no scanner report' };
  };

  try {
    const [base, head] = await Promise.all([
      readTree(range.repoPath, range.base),
      readTree(range.repoPath, range.head),
    ]);
    const pick = (t: Tree): TreeFile[] =>
      [...t.values()].filter(
        (f) => isInfrastructure(f.path) && base.get(f.path)?.oid !== head.get(f.path)?.oid,
      );
    if (!pick(head).length)
      return {
        status: 'ok',
        introduced: [],
        notes: [],
        evidence: emptyEvidence(NAME, 'no infrastructure file changed'),
      };
    const contents = await readBlobs(
      range.repoPath,
      [...pick(base), ...pick(head)].map((f) => f.oid),
    );
    const text = (f: TreeFile) => contents.get(f.oid)!;
    const found = { base: [] as Located[], head: [] as Located[] };
    for (const [side, files] of [
      ['base', pick(base)],
      ['head', pick(head)],
    ] as const)
      for (const f of files) if (isCompose(f.path)) found[side].push(...composeFindings(f.path, text(f)));

    const config = await withScratch(opts, async (dir) => {
      // Inline "ignore" comments are defused: a change must not silence its own finding.
      const defuse = (t: string) => t.replace(/\b(?:trivy|tfsec):ignore/gi, 'no-ignore');
      await mkdir(join(dir, 'base'), { recursive: true });
      await materialize(range.repoPath, pick(base), join(dir, 'base'), defuse);
      await materialize(range.repoPath, pick(head), join(dir, 'head'), defuse);
      return trivy({
        network: 'none',
        mounts: [[dir, '/scan']],
        args: [
          ...['config', '--skip-check-update', '--cache-dir', '/tmp/trivy'],
          ...['--format', 'json', '--quiet', '/scan'],
        ],
      });
    });
    if (!config.report) return unavailable(NAME, config.reason, config.evidence);
    for (const r of config.report.Results ?? []) {
      const [, side, path] = /^(base|head)\/(.*)$/.exec(r.Target) ?? [];
      if (!side) continue;
      for (const m of r.Misconfigurations ?? []) {
        const level = severity(m.Severity);
        const line = m.CauseMetadata?.StartLine;
        found[side as 'base' | 'head'].push({
          id: m.ID,
          subject: path!,
          severity: level,
          key: `${m.ID}\0${m.Message.replaceAll(path!, '')}`,
          detail: `${m.ID}, ${level}, at ${path}${line ? `:${line}` : ''}: ${m.Title}`,
        });
      }
    }

    const notes: string[] = [];
    const images = { base: new Set<string>(), head: new Set<string>() };
    const declaredIn = new Map<string, string[]>();
    for (const f of pick(base)) imageReferences(f.path, text(f)).images.forEach((i) => images.base.add(i));
    for (const f of pick(head)) {
      const refs = imageReferences(f.path, text(f));
      for (const i of refs.images) {
        images.head.add(i);
        declaredIn.set(i, [...(declaredIn.get(i) ?? []), f.path]);
      }
      notes.push(
        ...refs.unresolved.map(
          (i) => `the image ${i} in ${f.path} depends on a build argument and was not scanned`,
        ),
      );
    }
    const added = [...images.head].filter((i) => !images.base.has(i));
    notes.push(...added.slice(limit).map((i) => `the image ${i} was not scanned (only ${limit} at a time)`));
    const cache = join(opts.cacheDir, 'trivy');
    await mkdir(cache, { recursive: true });
    const vulnerabilities = async (image: string): Promise<Located[] | string> => {
      const r = await trivy({
        network: 'bridge',
        mounts: [],
        writable: [[cache, '/cache']],
        args: [
          ...['image', '--image-src', 'remote', '--scanners', 'vuln', '--cache-dir', '/cache'],
          ...['--format', 'json', '--quiet', '--', image],
        ],
      });
      if (!r.report) return r.reason;
      return (r.report.Results ?? []).flatMap((x) =>
        (x.Vulnerabilities ?? []).map((v) => {
          const level = severity(v.Severity);
          return {
            id: v.VulnerabilityID,
            subject: image,
            files: declaredIn.get(image) ?? [],
            severity: level,
            key: `${v.VulnerabilityID}\0${v.PkgName}`,
            detail: `${image} has ${v.VulnerabilityID}, ${level}, in ${v.PkgName} ${v.InstalledVersion}${v.FixedVersion ? ` (fixed in ${v.FixedVersion})` : ''}`,
          };
        }),
      );
    };
    const news = introduced(found.base, found.head);
    for (const image of added.slice(0, limit)) {
      const now = await vulnerabilities(image);
      if (typeof now === 'string') return unavailable(NAME, `image ${image}: ${now}`, config.evidence);
      const replaced = [...images.base].filter(
        (i) => repository(i) === repository(image) && !images.head.has(i),
      );
      const before: Located[] = [];
      for (const i of replaced) {
        const old = await vulnerabilities(i);
        // The old image may be gone from its registry: then everything in the new one counts.
        if (typeof old === 'string') notes.push(`the replaced image ${i} could not be scanned to compare`);
        else before.push(...old);
      }
      const known = new Set(before.map((b) => b.key));
      const seen = new Set<string>();
      news.push(
        ...now
          .filter((v) => !known.has(v.key) && !seen.has(v.key) && seen.add(v.key))
          .map(({ id, subject, files, severity: s, detail }) => ({
            id,
            subject,
            ...(files ? { files } : {}),
            severity: s,
            detail,
          })),
      );
    }
    config.evidence.stdoutTail = redactSecrets(
      news
        .map((f) => f.detail)
        .join('\n')
        .slice(0, 6000),
    );
    return { status: 'ok', introduced: news, notes, evidence: config.evidence };
  } catch (e) {
    return unavailable(NAME, (e as Error).message);
  }
}

/**
 * CycloneDX bill of materials of a commit, from its lockfiles and manifests. Made without a network.
 * Null when it could not be made: the release then says that it is missing.
 */
export async function scanBillOfMaterials(
  source: { repoPath: string; sha: string },
  opts: ScanOptions,
): Promise<string | null> {
  const tree = await readTree(source.repoPath, source.sha);
  const files = [...tree.values()].filter(
    (f) => isLockfile(f.path) || (basename(f.path) === 'package.json' && !f.path.includes('node_modules/')),
  );
  return withScratch(opts, async (dir) => {
    await materialize(source.repoPath, files, join(dir, 'source'));
    await mkdir(join(dir, 'source'), { recursive: true });
    const r = await runProcess(
      scanContainer({
        docker: opts.docker ?? 'docker',
        network: 'none',
        memory: '1g',
        mounts: [[dir, '/scan']],
        env: { HOME: '/tmp' },
        workdir: '/tmp',
        image: TRIVY_IMAGE,
        args: [
          ...['fs', '--format', 'cyclonedx', '--offline-scan', '--skip-db-update', '--skip-java-db-update'],
          ...['--cache-dir', '/tmp/trivy', '--quiet', '/scan/source'],
        ],
      }),
      { env: minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG']), timeoutMs: 300_000 },
    );
    try {
      const bom = JSON.parse(r.stdout) as { bomFormat?: string };
      return r.exitCode === 0 && bom.bomFormat === 'CycloneDX' ? r.stdout : null;
    } catch {
      return null;
    }
  });
}
