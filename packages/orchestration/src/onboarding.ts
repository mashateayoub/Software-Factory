import { posix } from 'node:path';
import { architectureViolations, indexCommit, isTestFile, readBlobs } from '@factory/code-index';
import { FactoryError, type GateCommandSpec, type ProjectCreate, type Sandbox } from '@factory/contracts';
import { STACK_FILES, proposeTestMatrix } from '@factory/domain';
import { evaluateGateCommand } from '@factory/policy-engine';
import { isLockfile } from '@factory/quality-gates';
import { git } from '@factory/workspace-manager';
import { nodeSetup, pythonSetup } from './dependency-setup.js';

export interface Improvement {
  priority: 'high' | 'medium' | 'low';
  title: string;
  why: string;
}
export interface RepositoryReport {
  path: string;
  branch: string;
  commit: string;
  files: number;
  languages: Array<{ name: string; files: number }>;
  /** Top folders with what is in them. */
  areas: Array<{ path: string; files: number; tests: number }>;
  /** Files most of the others depend on: where a change reaches furthest. */
  central: Array<{ path: string; importedBy: number }>;
  dependencies: { manifests: string[]; lockfiles: string[]; direct: number };
  frameworks: string[];
  documents: string[];
  pipelines: string[];
  tests: { files: number; proposed: ReturnType<typeof proposeTestMatrix>['matrix'] };
  improvements: Improvement[];
  /** Ready to send as a new project. Commands come from the repository and have not been run. */
  project: Pick<ProjectCreate, 'repositoryPath' | 'defaultBranch' | 'gates'> & {
    name: string;
    sandbox: Partial<Sandbox>;
  };
}

const LANGUAGES: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  py: 'Python',
  go: 'Go',
  rs: 'Rust',
  java: 'Java',
  kt: 'Kotlin',
  rb: 'Ruby',
  php: 'PHP',
  cs: 'C#',
  sql: 'SQL',
  css: 'CSS',
  html: 'HTML',
  sh: 'Shell',
};
const gate = (
  g: 'C' | 'D',
  name: string,
  argv: string[],
  type?: GateCommandSpec['type'],
): GateCommandSpec => ({
  gate: g,
  name,
  argv,
  timeoutMs: 600_000,
  ...(type ? { type } : {}),
});

/** How the repository says it is built and tested. */
function commands(
  text: (path: string) => string | undefined,
  paths: readonly string[],
): { gates: GateCommandSpec[]; setup?: string[]; image?: string; needsSetup?: boolean } {
  const has = (p: string) => paths.includes(p);
  const gates: GateCommandSpec[] = [];
  const manifest = text('package.json');
  if (manifest !== undefined) {
    let scripts: Record<string, string> = {};
    let engine = '';
    let manager = '';
    let installs = false;
    try {
      const p = JSON.parse(manifest) as {
        scripts?: typeof scripts;
        engines?: { node?: string };
        packageManager?: string;
        dependencies?: object;
        devDependencies?: object;
      };
      scripts = p.scripts ?? {};
      engine = p.engines?.node ?? '';
      manager = p.packageManager ?? '';
      installs = Object.keys({ ...p.dependencies, ...p.devDependencies }).length > 0;
    } catch {
      /* unreadable: nothing to propose */
    }
    for (const [names, kind] of [
      [['lint'], 'C'],
      [['typecheck', 'type-check', 'check-types'], 'C'],
      [['format:check', 'prettier:check'], 'C'],
      [['build'], 'C'],
      [['test:unit'], 'D'],
      [['test'], 'D'],
      [['test:integration'], 'D'],
    ] as const) {
      const name = names.find((n) => scripts[n]);
      if (!name) continue;
      // The placeholder npm writes is not a test.
      if (/no test specified/.test(scripts[name]!)) continue;
      const type = name === 'test:integration' ? 'integration' : kind === 'D' ? 'unit' : undefined;
      gates.push(gate(kind, name.replace(':', '-'), ['npm', 'run', name], type));
    }
    // npm runs the scripts whatever installed the packages; the image has no other package manager.
    const setup = nodeSetup(has, text, manager);
    const major = /(\d+)/.exec(text('.nvmrc') ?? engine)?.[1];
    return {
      gates,
      image: `node:${major && Number(major) >= 18 ? major : 20}-bookworm`,
      ...(setup ? { setup } : { needsSetup: installs }),
    };
  }
  if (has('go.mod'))
    return {
      gates: [gate('C', 'vet', ['go', 'vet', './...']), gate('D', 'test', ['go', 'test', './...'], 'unit')],
      ...(has('go.sum') ? { setup: ['go', 'mod', 'download'] } : {}),
      image: `golang:${/^go (\d+\.\d+)/m.exec(text('go.mod') ?? '')?.[1] ?? '1.23'}-bookworm`,
    };
  if (has('pyproject.toml') || has('requirements.txt')) {
    const all = paths
      .filter((p) => /^[^/]*requirements[^/]*\.txt$|^pyproject\.toml$/.test(p))
      .map((p) => text(p) ?? '')
      .join('\n');
    const tools = ['ruff', 'mypy', 'pytest'].filter((t) => new RegExp(`\\b${t}\\b`).test(all));
    const setup = pythonSetup(paths, text, tools);
    // As modules: pip puts the commands of a user without rights to the image outside the PATH.
    return {
      ...(setup ? { setup } : {}),
      gates: [
        ...(tools.includes('ruff') ? [gate('C', 'ruff', ['python', '-m', 'ruff', 'check', '.'])] : []),
        ...(tools.includes('mypy') ? [gate('C', 'mypy', ['python', '-m', 'mypy', '.'])] : []),
        ...(tools.includes('pytest') ? [gate('D', 'pytest', ['python', '-m', 'pytest'], 'unit')] : []),
      ],
      image: 'python:3.12-bookworm',
    };
  }
  return { gates };
}

/**
 * What an existing repository contains and how to work on it. Read from its last commit: nothing is
 * checked out, run or written, so onboarding cannot change it.
 */
export async function inspectRepository(path: string, branch?: string): Promise<RepositoryReport> {
  const top = (await git(path, ['rev-parse', '--show-toplevel'], { allowFailure: true })).stdout.trim();
  if (!top) throw new FactoryError('VALIDATION_FAILED', `${path} is not a git repository`);
  const current = (await git(top, ['symbolic-ref', '--short', 'HEAD'], { allowFailure: true })).stdout.trim();
  const ref = branch ?? (current || 'main');
  const commit = (
    await git(top, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], { allowFailure: true })
  ).stdout.trim();
  if (!commit) throw new FactoryError('VALIDATION_FAILED', `${top} has no commit on ${ref}`);

  const index = await indexCommit(top, commit);
  const paths = [...index.tree.keys()].filter((p) => !p.split('/').includes('node_modules'));
  const wanted = [...index.tree.values()].filter(
    (f) =>
      (STACK_FILES.test(f.path) ||
        /^(?:\.nvmrc|[\w-]*requirements[\w.-]*\.txt|pnpm-lock\.yaml|yarn\.lock)$/.test(f.path)) &&
      !f.path.split('/').includes('node_modules') &&
      f.size < 5_000_000,
  );
  const contents = await readBlobs(
    top,
    wanted.map((f) => f.oid),
  );
  const texts = new Map(wanted.map((f) => [f.path, contents.get(f.oid)!]));
  const count = <K>(items: readonly K[]) => {
    const m = new Map<K, number>();
    for (const i of items) m.set(i, (m.get(i) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const tests = paths.filter(isTestFile);
  const { matrix, frameworks } = proposeTestMatrix(
    [...texts].map(([p, text]) => ({ path: p, text })),
    paths,
  );
  const how = commands((p) => texts.get(p), paths);
  const gates = how.gates.filter((g) => evaluateGateCommand(g.argv).decision === 'allow');
  const lockfiles = paths.filter(isLockfile);
  const manifests = wanted
    .map((f) => f.path)
    .filter((p) => /package\.json$|pyproject|go\.mod$|requirements/.test(p));
  const direct = new Set<string>();
  for (const [p, text] of texts)
    if (p.endsWith('package.json'))
      try {
        const json = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
        for (const k of ['dependencies', 'devDependencies'])
          for (const d of Object.keys(json[k] ?? {})) direct.add(d);
      } catch {
        /* counted as none */
      }
  const documents = paths.filter(
    (p) =>
      /^(?:README|CONTRIBUTING|SECURITY|AGENTS|CLAUDE|LICENSE|CHANGELOG)(?:\.\w+)?$/i.test(p) ||
      /^docs\/[^/]+\.md$/.test(p),
  );
  const pipelines = paths.filter((p) =>
    /^\.github\/workflows\/.+\.ya?ml$|^Jenkinsfile$|^\.gitlab-ci\.yml$/.test(p),
  );
  const cycles = architectureViolations(index, [
    { kind: 'no-cycles', id: 'cycles', reason: 'import cycles', within: ['**'] },
  ]);
  const large = [...index.modules.values()].filter(
    (m) => !isTestFile(m.path) && Math.max(0, ...m.symbols.map((s) => s.endLine)) > 800,
  );
  const secretFiles = paths.filter((p) => /(?:^|\/)\.env(?:\.(?!example|sample|template)[\w.-]+)?$/.test(p));
  const hasDoc = (re: RegExp) => documents.some((d) => re.test(d));
  const improvements: Improvement[] = [
    ...(secretFiles.length
      ? [
          {
            priority: 'high' as const,
            title: `Remove ${secretFiles.join(', ')} from git`,
            why: 'Environment files usually hold credentials; anyone with the repository has them',
          },
        ]
      : []),
    ...(!tests.length
      ? [
          {
            priority: 'high' as const,
            title: 'Add a first test',
            why: 'No test was found, so a change cannot be shown to work',
          },
        ]
      : []),
    ...(!gates.some((g) => g.gate === 'D')
      ? [
          {
            priority: 'high' as const,
            title: 'Add a command that runs the tests',
            why: 'None was found; gate D needs one',
          },
        ]
      : []),
    ...(how.needsSetup && gates.length
      ? [
          {
            priority: 'high' as const,
            title: 'Say how the dependencies are installed',
            why: 'No install command could be proposed, so the checks would run without the packages they need: set the setup command of the project first',
          },
        ]
      : []),
    ...(manifests.some((m) => m.endsWith('package.json')) && !lockfiles.length
      ? [
          {
            priority: 'high' as const,
            title: 'Commit a lockfile',
            why: 'Without it every install can give other versions, and they cannot be scanned',
          },
        ]
      : []),
    ...(!pipelines.length
      ? [
          {
            priority: 'medium' as const,
            title: 'Add a pipeline',
            why: 'Nothing checks a change on the host; the factory can propose one from the gates',
          },
        ]
      : []),
    ...(cycles.length
      ? [
          {
            priority: 'medium' as const,
            title: `Break ${cycles.length} import cycle${cycles.length === 1 ? '' : 's'}`,
            why: cycles
              .slice(0, 3)
              .map((c) => c.message)
              .join('; '),
          },
        ]
      : []),
    ...(!gates.some((g) => g.gate === 'C')
      ? [
          {
            priority: 'medium' as const,
            title: 'Add a linter or a type check',
            why: 'No command checks the code without running it',
          },
        ]
      : []),
    ...(!hasDoc(/^README/i)
      ? [
          {
            priority: 'medium' as const,
            title: 'Write a README',
            why: 'People and agents have to guess what this is and how to run it',
          },
        ]
      : []),
    ...(!hasDoc(/^(?:AGENTS|CLAUDE)\.md$/)
      ? [
          {
            priority: 'low' as const,
            title: 'Add instructions for agents',
            why: 'The factory can generate AGENTS.md and CLAUDE.md from the project knowledge',
          },
        ]
      : []),
    ...(large.length
      ? [
          {
            priority: 'low' as const,
            title: 'Split the largest files',
            why: `More than 800 lines: ${large
              .slice(0, 5)
              .map((m) => m.path)
              .join(', ')}`,
          },
        ]
      : []),
  ];
  return {
    path: top,
    branch: ref,
    commit,
    files: paths.length,
    languages: count(paths.flatMap((p) => LANGUAGES[/\.(\w+)$/.exec(p)?.[1] ?? ''] ?? [])).map(
      ([name, files]) => ({ name, files }),
    ),
    areas: count(paths.map((p) => (p.includes('/') ? p.split('/')[0]! : '.')))
      .slice(0, 20)
      .map(([p, files]) => ({
        path: p,
        files,
        tests: tests.filter((t) => (p === '.' ? !t.includes('/') : t.startsWith(`${p}/`))).length,
      })),
    central: [...index.importers.entries()]
      .map(([p, by]) => ({ path: p, importedBy: by.length }))
      .filter((c) => c.importedBy > 1)
      .sort((a, b) => b.importedBy - a.importedBy || a.path.localeCompare(b.path))
      .slice(0, 10),
    dependencies: { manifests, lockfiles, direct: direct.size },
    frameworks,
    documents,
    pipelines,
    tests: { files: tests.length, proposed: matrix },
    improvements,
    project: {
      name: posix.basename(top),
      repositoryPath: top,
      defaultBranch: ref,
      gates,
      sandbox: { ...(how.image ? { image: how.image } : {}), ...(how.setup ? { setup: how.setup } : {}) },
    },
  };
}
