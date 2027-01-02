import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { resolve } from 'node:path';
import { Argument, Command, Option } from 'commander';
import { lineDiff } from './line-diff.js';
import { minimalEnv, runProcess } from '@factory/provider-sdk';
import { ApiError, CLI_VERSION, EXIT, FactoryClient } from './client.js';

try {
  process.loadEnvFile('.env');
} catch {
  /* optional */
}

// API responses are rendered loosely for display; the API itself validates with Zod.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
// Not an option of the program: it would also catch the `--version` of `release prepare` and others.
if (['--version', '-V'].includes(process.argv[2] ?? '')) {
  console.log(CLI_VERSION);
  process.exit(0);
}

const program = new Command();
program
  .name('factory')
  .addHelpText('after', '\n`factory --version` prints the version of this command.')
  .description('Software Factory CLI — a thin client of the factory control-plane API')
  .option('--api <url>', 'API base URL', process.env.FACTORY_API_URL ?? 'http://127.0.0.1:3100')
  .option('--json', 'machine-readable JSON output', false)
  .option(
    '--actor <name>',
    'actor recorded in the audit trail',
    process.env.FACTORY_ACTOR ?? process.env.USER ?? 'cli-user',
  );

const client = () => {
  const o = program.opts<{ api: string; actor: string }>();
  return new FactoryClient(o.api, process.env.FACTORY_API_TOKEN || undefined, o.actor);
};
const asJson = () => program.opts<{ json: boolean }>().json;
const out = (data: unknown, human: () => void) =>
  asJson() ? console.log(JSON.stringify(data, null, 2)) : human();
const table = (rows: Array<Record<string, unknown>>) =>
  rows.length ? console.table(rows) : console.log('(none)');
const PLANNING = ['auto', 'none', 'single', 'dual'];
/** "waits for codex until …" while work waits for a usage limit, otherwise ''. */
const waits = (x: Json) =>
  x.waiting && Date.parse(x.waiting.until) > Date.now()
    ? `waits for ${x.waiting.provider} until ${new Date(x.waiting.until).toLocaleString()}`
    : '';
const collect = (v: string, prev: string[]) => [...prev, v];
function started(t: Json) {
  out(t, () => console.log(`${t.key} ${t.title} (${t.id})\nRun it with: factory task run ${t.id}`));
}
const documents = (paths: string[]) =>
  paths.map((p) => ({ title: p.split('/').pop()!, content: readFileSync(p, 'utf8') }));

/** "D:unit:node --test" → { gate, name, argv } (argv is split on spaces; no shell is ever used). */
function parseGate(spec: string) {
  const [kind, name, ...cmd] = spec.split(':');
  const [gate, type] = (kind ?? '').split('/'); // e.g. D/integration
  const argv = cmd.join(':').trim().split(/\s+/).filter(Boolean);
  if ((gate !== 'C' && gate !== 'D') || !name || !argv.length)
    throw new ApiError(
      400,
      'VALIDATION_FAILED',
      `invalid --gate "${spec}" (expected C|D[/test type]:name:command args)`,
    );
  return { gate, name, argv, timeoutMs: 600_000, ...(type ? { type } : {}) };
}

const SUCCESS_STATES = new Set(['APPROVAL_PENDING', 'APPROVED', 'MERGED', 'COMPLETED']);

// ---------- doctor ----------
program
  .command('doctor')
  .description('Check local tooling, the API, the database and provider authentication')
  .action(async () => {
    const checks: Array<{ check: string; ok: boolean; detail: string }> = [];
    for (const [name, argv] of [
      ['node', ['node', '--version']],
      ['git', ['git', '--version']],
      ['docker', ['docker', 'info', '--format', '{{.ServerVersion}}']],
      ['gh (optional)', ['gh', 'auth', 'status', '--hostname', 'github.com']],
    ] as const) {
      const r = await runProcess([...argv], { env: minimalEnv(['DOCKER_HOST']), timeoutMs: 15_000 });
      checks.push({
        check: name,
        ok: r.exitCode === 0,
        detail: (r.exitCode === 0 ? r.stdout : r.stderr || 'not available').trim().split('\n')[0] ?? '',
      });
    }
    try {
      const h = await client().get<Json>('/health');
      checks.push({ check: 'api', ok: true, detail: `${program.opts().api} (worker ${h.worker})` });
      checks.push({ check: 'database', ok: h.database === 'ok', detail: h.database });
      checks.push({
        check: 'version (optional)',
        ok: h.version === CLI_VERSION,
        detail: `command ${CLI_VERSION}, API ${h.version ?? 'unknown'}`,
      });
      const disk = await client().get<Json>('/housekeeping');
      const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
      checks.push({
        check: 'disk',
        ok: disk.free === null || disk.free > 2e9,
        detail: `workspaces ${gb(disk.workspaces)}, logs ${gb(disk.artifacts)}${disk.free === null ? '' : `, ${gb(disk.free)} free`}`,
      });
      for (const p of await client().get<Json[]>('/projects'))
        if (!p.archivedAt)
          checks.push({
            check: `merges:${p.slug} (optional)`,
            ok: p.mergedResults.tested,
            detail: p.mergedResults.detail,
          });
      const providers = await client().get<Json[]>('/providers/status?refresh=1');
      for (const p of providers)
        checks.push({
          check: `provider:${p.health.provider}`,
          ok: p.health.status === 'healthy',
          detail: `${p.health.version ?? '-'} ${p.health.detail}`,
        });
    } catch (e) {
      checks.push({ check: 'api', ok: false, detail: (e as Error).message });
    }
    out(checks, () => {
      for (const c of checks) console.log(`${c.ok ? '✔' : '✘'} ${c.check.padEnd(22)} ${c.detail}`);
    });
    if (checks.some((c) => !c.ok && !c.check.includes('optional'))) process.exitCode = EXIT.ERROR;
  });

// ---------- providers ----------
program
  .command('providers')
  .description('Provider commands')
  .command('status')
  .option('--refresh', 'bypass the health cache', false)
  .action(async (o: { refresh: boolean }) => {
    const data = await client().get<Json[]>(`/providers/status${o.refresh ? '?refresh=1' : ''}`);
    out(data, () =>
      table(
        data.map((p) => ({
          provider: p.health.provider,
          status: p.health.status,
          version: p.health.version,
          auth: p.health.authMethod,
          structuredOutput: p.capabilities?.structuredOutput,
          detail: p.health.detail,
        })),
      ),
    );
  });

// ---------- projects ----------
const SCAN_MODES = ['off', 'warn', 'block'];
const scanOptions = (c: Command) =>
  c
    .addOption(
      new Option(
        '--scan-dependencies <mode>',
        'check changed lockfiles for known vulnerabilities (sends package names and versions to api.osv.dev)',
      ).choices(SCAN_MODES),
    )
    .addOption(
      new Option('--scan-code <mode>', 'check changed files for unsafe patterns (Semgrep, offline)').choices(
        SCAN_MODES,
      ),
    )
    .addOption(
      new Option(
        '--scan-infrastructure <mode>',
        'check Docker, Kubernetes and Terraform files, and the images they use (Trivy)',
      ).choices(SCAN_MODES),
    )
    .option(
      '--build-images',
      'infrastructure scan: build the images a change defines and scan those. Runs the Dockerfile an agent wrote, with a network, before you approve it',
    )
    .option('--no-build-images', 'infrastructure scan: go by the base images a Dockerfile names')
    .addOption(
      new Option(
        '--scan-min-severity <level>',
        'lowest severity that warns or blocks, for every scan',
      ).choices(['low', 'medium', 'high', 'critical']),
    );
interface ScanFlags {
  scanDependencies?: string;
  scanCode?: string;
  scanInfrastructure?: string;
  scanMinSeverity?: string;
  buildImages?: boolean;
}
const anyScan = (o: ScanFlags) =>
  !!(o.scanDependencies || o.scanCode || o.scanInfrastructure || o.scanMinSeverity) ||
  o.buildImages !== undefined;
const SCANS_OFF = {
  infrastructure: { mode: 'off', minSeverity: 'high' },
  dependencies: { mode: 'off', minSeverity: 'high' },
  staticAnalysis: { mode: 'off', minSeverity: 'high' },
};
/** The complete scanner settings after applying the given flags, or nothing when none was given. */
const scannersFrom = (o: ScanFlags, current: Json) =>
  anyScan(o)
    ? {
        scanners: {
          infrastructure: {
            mode: o.scanInfrastructure ?? current.infrastructure.mode,
            minSeverity: o.scanMinSeverity ?? current.infrastructure.minSeverity,
            ...(o.buildImages === undefined ? {} : { buildImages: o.buildImages }),
          },
          dependencies: {
            mode: o.scanDependencies ?? current.dependencies.mode,
            minSeverity: o.scanMinSeverity ?? current.dependencies.minSeverity,
          },
          staticAnalysis: {
            mode: o.scanCode ?? current.staticAnalysis.mode,
            minSeverity: o.scanMinSeverity ?? current.staticAnalysis.minSeverity,
          },
        },
      }
    : {};
const project = program.command('project').description('Project commands');
scanOptions(project.command('create'))
  .requiredOption('--name <name>')
  .requiredOption('--repo <path>', 'absolute path to a local git repository')
  .option('--branch <branch>', 'base branch', 'main')
  .option('--description <text>', '', '')
  .option(
    '--gate <spec>',
    'quality gate "C|D:name:command args" (repeatable); D/integration names what a test command tests',
    collect,
    [],
  )
  .addOption(
    new Option('--integration <mode>', 'how approved work reaches the base branch')
      .choices(['local-merge', 'pull-request'])
      .default('local-merge'),
  )
  .option('--remote <name>', 'git remote for pull-request integration', 'origin')
  .option('--no-draft', 'open pull requests ready for review instead of as drafts')
  .addOption(
    new Option('--sandbox <mode>', 'where quality-gate commands run')
      .choices(['container', 'host'])
      .default('container'),
  )
  .option('--sandbox-image <image>', 'container image for gate commands', 'node:20-bookworm')
  .option(
    '--setup <command>',
    'run before the gates with network access, e.g. "npm ci" (network is removed afterwards)',
  )
  .action(
    async (
      o: {
        name: string;
        repo: string;
        branch: string;
        description: string;
        gate: string[];
        integration: string;
        remote: string;
        draft: boolean;
        sandbox: string;
        sandboxImage: string;
        setup?: string;
      } & ScanFlags,
    ) => {
      const p = await client().post<Json>('/projects', {
        name: o.name,
        repositoryPath: o.repo,
        defaultBranch: o.branch,
        description: o.description,
        gates: o.gate.map(parseGate),
        integration: { mode: o.integration, remote: o.remote, draft: o.draft },
        sandbox: {
          mode: o.sandbox,
          image: o.sandboxImage,
          ...(o.setup ? { setup: o.setup.split(/\s+/).filter(Boolean) } : {}),
        },
        ...scannersFrom(o, SCANS_OFF),
      });
      out(p, () =>
        console.log(`created project ${p.name} (${p.id}) slug=${p.slug} integration=${p.integration.mode}`),
      );
    },
  );
project
  .command('list')
  .option('--archived', 'include archived projects', false)
  .action(async (o: { archived: boolean }) => {
    const ps = (await client().get<Json[]>('/projects')).filter((p) => o.archived || !p.archivedAt);
    out(ps, () =>
      table(
        ps.map((p) => ({
          id: p.id,
          slug: p.slug,
          repo: p.repositoryPath,
          branch: p.defaultBranch,
          gates: p.gates.length,
          integration: p.integration.mode,
        })),
      ),
    );
  });
const scansText = (p: Json) =>
  `dependency-scan=${p.scanners.dependencies.mode}(${p.scanners.dependencies.minSeverity}) code-scan=${p.scanners.staticAnalysis.mode}(${p.scanners.staticAnalysis.minSeverity}) infrastructure-scan=${p.scanners.infrastructure.mode}(${p.scanners.infrastructure.minSeverity})${p.scanners.infrastructure.buildImages ? ' builds-images' : ''}`;
const num = (v: string) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`expected a positive number, got ${v}`);
  return n;
};
scanOptions(project.command('update <id>'))
  .description('Change scheduling (auto-run), budget or security scans')
  .option('--auto-run', 'start READY tasks automatically')
  .option('--no-auto-run', 'stop starting tasks automatically')
  .option('--budget-usd <amount>', 'ceiling on reported provider cost (USD)', num)
  .option('--budget-tokens <count>', 'ceiling on reported provider tokens', num)
  .option('--clear-budget', 'remove the budget')
  .action(
    async (
      id: string,
      o: {
        autoRun?: boolean;
        budgetUsd?: number;
        budgetTokens?: number;
        clearBudget?: boolean;
      } & ScanFlags,
    ) => {
      const budget =
        o.clearBudget || o.budgetUsd !== undefined || o.budgetTokens !== undefined
          ? {
              ...(o.budgetUsd !== undefined ? { usd: o.budgetUsd } : {}),
              ...(o.budgetTokens !== undefined ? { tokens: Math.round(o.budgetTokens) } : {}),
            }
          : undefined;
      const before = anyScan(o) ? await client().get<Json>(`/projects/${id}`) : null;
      const p = await client().patch<Json>(`/projects/${id}`, {
        ...(o.autoRun !== undefined ? { scheduling: { autoRun: o.autoRun } } : {}),
        ...(budget ? { budget } : {}),
        ...(before ? scannersFrom(o, before.scanners) : {}),
      });
      out(p, () =>
        console.log(
          `${p.name}: autoRun=${p.scheduling.autoRun} budget=${JSON.stringify(p.budget)} ${scansText(p)}`,
        ),
      );
    },
  );
const finding = program
  .command('finding')
  .description('Scanner findings a gate reported, and the ones a person decided to live with');
/** The open findings of the last gates of a task, or of a release. */
const openFindings = async (o: {
  task?: string;
  release?: string;
}): Promise<{ projectId: string; findings: Json[] }> => {
  if (!o.task === !o.release) throw new Error('name either --task or --release');
  if (o.release) {
    const r = await client().get<Json>(`/releases/${o.release}`);
    return {
      projectId: r.projectId,
      findings: (r.evidence?.gates ?? []).flatMap((g: Json) => g.findings ?? []),
    };
  }
  const { task: t, gates } = await client().get<Json>(`/tasks/${o.task}`);
  const last = gates.at(-1);
  return {
    projectId: t.projectId,
    findings: gates
      .filter((g: Json) => g.runNumber === last.runNumber && g.cycle === last.cycle)
      .flatMap((g: Json) => g.result.findings ?? []),
  };
};
finding
  .command('list')
  .description('What stops a task or a release, or with --project what was accepted')
  .option('--task <id>')
  .option('--release <id>')
  .option('--project <id>')
  .action(async (o: { task?: string; release?: string; project?: string }) => {
    if (o.project) {
      const all = await client().get<Json[]>(`/projects/${o.project}/accepted-findings`);
      out(all, () => {
        for (const f of all)
          console.log(
            `${f.accepted.id}  until ${f.accepted.until}, by ${f.accepted.by}: ${f.accepted.reason}\n  ${f.detail}`,
          );
      });
      return;
    }
    const { findings } = await openFindings(o);
    out(findings, () => {
      for (const f of findings) console.log(`${f.fingerprint}  ${f.detail}`);
    });
  });
finding
  .command('accept <fingerprint>')
  .description('Live with exactly this finding until a date. Everything else still blocks')
  .option('--task <id>', 'the task that reported it')
  .option('--release <id>', 'the release that reported it')
  .requiredOption('--reason <text>', 'why it is acceptable; shown in every approval and release')
  .requiredOption('--until <date>', 'last day it holds, YYYY-MM-DD, at most a year from now')
  .action(
    async (fingerprint: string, o: { task?: string; release?: string; reason: string; until: string }) => {
      const { projectId } = await openFindings(o);
      const f = await client().post<Json>(`/projects/${projectId}/accepted-findings`, {
        ...(o.task ? { taskId: o.task } : { releaseId: o.release }),
        fingerprint,
        reason: o.reason,
        until: o.until,
      });
      out(f, () =>
        console.log(
          `${f.id} in ${f.subject} is accepted until ${f.accepted.until}. It counts from the next run: ${o.task ? 'retry the task' : 'prepare the release again'}.`,
        ),
      );
    },
  );
finding
  .command('withdraw <id>')
  .description('Let an accepted finding count again')
  .requiredOption('--project <id>')
  .action(async (id: string, o: { project: string }) => {
    const r = await client().delete<Json>(`/projects/${o.project}/accepted-findings/${id}`);
    out(r, () => console.log('It counts again from the next run of the gates.'));
  });
project
  .command('quality <id>')
  .description('Show the quality policy as JSON, or replace parts of it (and the gate commands) from a file')
  .option('--file <path>', '{"gates": [...], "quality": {"architecture": ..., "tests": ..., "risk": ...}}')
  .action(async (id: string, o: { file?: string }) => {
    const p = o.file
      ? await client().patch<Json>(`/projects/${id}`, JSON.parse(readFileSync(o.file, 'utf8')))
      : await client().get<Json>(`/projects/${id}`);
    console.log(JSON.stringify({ gates: p.gates, quality: p.quality }, null, 2));
  });
project
  .command('services <id>')
  .description('Show the services the gates can use, e.g. a database, or replace them from a file')
  .option(
    '--file <path>',
    '[{"name": "db", "image": "postgres:16-alpine", "user": "70:70", "env": {...}, "ready": [...], "gateEnv": {...}}]',
  )
  .action(async (id: string, o: { file?: string }) => {
    let p = await client().get<Json>(`/projects/${id}`);
    if (o.file)
      p = await client().patch<Json>(`/projects/${id}`, {
        sandbox: { ...p.sandbox, services: JSON.parse(readFileSync(o.file, 'utf8')) },
      });
    console.log(JSON.stringify(p.sandbox.services ?? [], null, 2));
  });
project
  .command('propose-tests <id>')
  .description('The kinds of test the project seems to need, judged from its files')
  .action(async (id: string) => {
    const r = await client().get<Json>(`/projects/${id}/test-proposal`);
    out(r, () => {
      console.log([...r.languages, ...r.frameworks].join(', ') || 'no known stack');
      table(
        r.matrix.map((m: Json) => ({
          type: m.type,
          required: m.required,
          command: r.configured.includes(m.type) ? 'yes' : 'no',
          reason: m.reason,
        })),
      );
    });
  });
project
  .command('trace <id>')
  .description('The requirement a commit or a file exists for')
  .option('--commit <sha>')
  .option('--path <file>')
  .action(async (id: string, o: { commit?: string; path?: string }) => {
    const q = new URLSearchParams({
      ...(o.commit ? { commit: o.commit } : {}),
      ...(o.path ? { path: o.path } : {}),
    });
    const rows = await client().get<Json[]>(`/projects/${id}/trace?${q}`);
    out(rows, () =>
      table(
        rows.map((r) => ({
          commit: r.commit.slice(0, 10),
          task: r.task?.key ?? '',
          specification: r.specification?.key ?? '',
          requirements: r.requirements.map((x: Json) => `${x.id} ${x.statement ?? ''}`).join('; '),
          subject: r.subject,
        })),
      ),
    );
  });
project
  .command('pipeline <id>')
  .description("Propose a CI pipeline that runs the project's gates; it becomes a task to review")
  .addOption(new Option('--system <name>').choices(['github-actions', 'jenkins']).makeOptionMandatory())
  .action(async (id: string, o: { system: string }) => {
    const t = await client().post<Json>(`/projects/${id}/pipeline`, { system: o.system });
    out(t, () => console.log(`${t.key} ${t.title} (${t.id})`));
  });
project
  .command('delivery <id>')
  .description('Show build, artifacts and staging environments as JSON, or replace them from a file')
  .option('--file <path>')
  .action(async (id: string, o: { file?: string }) => {
    const p = o.file
      ? await client().patch<Json>(`/projects/${id}`, { delivery: JSON.parse(readFileSync(o.file, 'utf8')) })
      : await client().get<Json>(`/projects/${id}`);
    console.log(JSON.stringify(p.delivery, null, 2));
  });
project
  .command('onboard <path>')
  .description('Describe an existing repository and how to work on it; changes nothing')
  .option('--branch <branch>')
  .action(async (path: string, o: { branch?: string }) => {
    const r = await client().post<Json>('/repositories/inspect', { path: resolve(path), ...o });
    out(r, () => {
      console.log(`${r.path} at ${r.branch} ${r.commit.slice(0, 10)}: ${r.files} files`);
      console.log([...r.languages.map((l: Json) => `${l.name} ${l.files}`), ...r.frameworks].join(', '));
      console.log('\nCommands found (not run):');
      table(r.project.gates.map((g: Json) => ({ gate: g.gate, name: g.name, command: g.argv.join(' ') })));
      console.log('\nSuggested improvements:');
      for (const i of r.improvements) console.log(`  ${i.priority.padEnd(6)} ${i.title}: ${i.why}`);
    });
  });
project
  .command('new <path>')
  .description('Create a repository with a working baseline and register it')
  .requiredOption('--name <name>')
  .option('--description <text>', '', '')
  .addOption(new Option('--template <name>').choices(['typescript', 'node']).default('typescript'))
  .action(async (path: string, o: Json) => {
    const r = await client().post<Json>('/repositories', { path: resolve(path), ...o });
    out(r, () => {
      console.log(`${r.project.name} created at ${r.project.repositoryPath} (${r.project.id})`);
      for (const g of r.gates) console.log(`  ${g.gate} ${g.status}: ${g.summary}`);
    });
  });
project.command('usage <id>').action(async (id: string) => {
  const u = await client().get<Json>(`/projects/${id}/usage`);
  out(u, () =>
    console.log(
      `executions ${u.usage.executions}  cost $${u.usage.costUsd.toFixed(4)}${u.budget.usd ? ` of $${u.budget.usd}` : ''}  tokens ${u.usage.tokens}${u.budget.tokens ? ` of ${u.budget.tokens}` : ''}`,
    ),
  );
});
project
  .command('report <id>')
  .description('What the project took: cost, tokens, time, repairs, findings and decisions of people')
  .action(async (id: string) => {
    const r = await client().get<Json>(`/projects/${id}/report`);
    out(r, () => {
      const t = r.totals;
      console.log(`${r.project.name}${r.period ? `: ${r.period.from} to ${r.period.to}` : ''}`);
      console.log(
        `tasks ${t.completedTasks} of ${t.tasks} completed  repairs ${t.repairs}  decisions of people ${t.decisions}`,
      );
      console.log(
        `executions ${t.executions} (${t.failedExecutions} failed)  cost $${t.costUsd}  tokens ${t.tokens}  time ${t.minutes} min${t.untimedExecutions ? ` (${t.untimedExecutions} without a usable time)` : ''}`,
      );
      console.log(`most tasks worked on at once: ${t.tasksAtOnce}`);
      table(r.usage);
      table(r.specifications);
      table(
        r.tasks.map((x: Json) => ({
          key: x.key,
          state: x.state,
          risk: x.risk,
          implementer: x.implementer,
          reviewer: x.reviewer,
          runs: x.runs,
          repairs: x.repairs,
          findings: Object.entries(x.findings)
            .map(([severity, n]) => `${n} ${severity}`)
            .join(', '),
        })),
      );
      table(r.decisions.map((d: Json) => ({ at: d.at, who: d.actor, what: d.what, subject: d.subject })));
      if (r.auditTruncated)
        console.log('The audit trail is longer than what was read: old decisions are missing.');
    });
  });
project.command('inspect <id>').action(async (id: string) => {
  const p = await client().get<Json>(`/projects/${id}`);
  const tasks = await client().get<Json[]>(`/tasks?projectId=${id}`);
  out({ project: p, tasks }, () => {
    console.log(`${p.name} (${p.id})\nrepo: ${p.repositoryPath} @ ${p.defaultBranch}`);
    console.log(
      `integration: ${p.integration.mode}  autoRun: ${p.scheduling.autoRun}  budget: ${JSON.stringify(p.budget)}\nmerges: ${p.mergedResults.detail}\nscans: ${scansText(p)}`,
    );
    table(tasks.map((t) => ({ key: t.key, id: t.id, state: t.state, risk: t.risk, title: t.title })));
  });
});

// ---------- tasks ----------
const task = program.command('task').description('Task commands');
task
  .command('create')
  .requiredOption('--project <id>')
  .requiredOption('--title <title>')
  .requiredOption('--objective <text>')
  .option('--description <text>', '', '')
  .option('--criteria <text>', 'acceptance criterion (repeatable, at least one)', collect, [])
  .option('--allow <glob>', 'allowed file glob (repeatable, at least one)', collect, [])
  .addOption(
    new Option('--kind <kind>')
      .choices(['feature', 'fix', 'refactor', 'security', 'docs', 'test'])
      .default('feature'),
  )
  .addOption(new Option('--implementer <provider>').choices(['codex', 'claude-code', 'mock']))
  .addOption(new Option('--reviewer <provider>').choices(['codex', 'claude-code', 'mock']))
  .addOption(new Option('--risk <level>').choices(['low', 'medium', 'high', 'critical']))
  .addOption(
    new Option('--planning <mode>', 'plan before implementing (auto: dual planning for high/critical risk)')
      .choices(['auto', 'none', 'single', 'dual'])
      .default('auto'),
  )
  .option('--depends-on <taskId>', 'dependency (repeatable)', collect, [])
  .action(async (o: Json) => {
    const t = await client().post<Json>('/tasks', {
      projectId: o.project,
      title: o.title,
      objective: o.objective,
      description: o.description,
      acceptanceCriteria: o.criteria,
      allowedPaths: o.allow,
      kind: o.kind,
      dependsOn: o.dependsOn,
      planning: o.planning,
      ...(o.implementer ? { implementerProvider: o.implementer } : {}),
      ...(o.reviewer ? { reviewerProvider: o.reviewer } : {}),
      ...(o.risk ? { risk: o.risk } : {}),
    });
    out(t, () =>
      console.log(
        `created ${t.key} (${t.id}) state=${t.state} risk=${t.risk} planning=${t.planning}\n  ${t.riskReasons.join('\n  ')}`,
      ),
    );
  });
task
  .command('list')
  .option('--project <id>')
  .option('--state <state>')
  .action(async (o: { project?: string; state?: string }) => {
    const q = new URLSearchParams({
      ...(o.project ? { projectId: o.project } : {}),
      ...(o.state ? { state: o.state } : {}),
    });
    const ts = await client().get<Json[]>(`/tasks?${q}`);
    out(ts, () =>
      table(
        ts.map((t) => ({
          key: t.key,
          id: t.id,
          state: t.state,
          waits: waits(t),
          risk: t.risk,
          impl: t.implementerProvider,
          review: t.reviewerProvider,
          title: t.title,
        })),
      ),
    );
  });
task
  .command('inspect <id>')
  .alias('show')
  .action(async (id: string) => {
    const d = await client().get<Json>(`/tasks/${id}`);
    out(d, () => {
      const t = d.task;
      console.log(
        `${t.key} ${t.title}\nstate: ${t.state}  risk: ${t.risk}  run: ${t.runNumber}  repair cycles: ${t.reviewCycles}\nbranch: ${t.branch ?? '-'}  baseline: ${t.baselineSha?.slice(0, 10) ?? '-'}\nworktree: ${t.worktreePath ?? '-'}\nplanning: ${t.planning}`,
      );
      console.log('acceptance criteria:');
      t.acceptanceCriteria.forEach((c: string, i: number) => console.log(`  ${i + 1}. ${c}`));
      if (waits(t)) console.log(`${waits(t)} (try now: factory task run ${t.id})\n  ${t.waiting.reason}`);
      console.log('\nexecutions:');
      table(
        d.executions.map((e: Json) => ({
          provider: e.provider,
          mode: e.mode,
          cycle: e.cycle,
          status: e.status,
          usage: e.result?.usage?.source,
          costUsd: e.result?.usage?.costUsd,
          error: e.result?.error?.code,
        })),
      );
      console.log('gates:');
      table(
        d.gates.map((g: Json) => ({
          run: g.runNumber,
          cycle: g.cycle,
          gate: g.result.gate,
          status: g.result.status,
          summary: g.result.summary.slice(0, 80),
        })),
      );
      console.log('reviews:');
      table(
        d.reviews.map((r: Json) => ({
          provider: r.provider,
          cycle: r.cycle,
          verdict: r.review.verdict,
          findings: r.review.findings
            .map((f: Json) => `${f.severity}${f.late ? ' (late)' : ''}:${f.file}`)
            .join(', '),
        })),
      );
      console.log('approvals:');
      table(
        d.approvals.map((a: Json) => ({
          id: a.id,
          status: a.status,
          ref: a.boundRef,
          sha: a.boundSha.slice(0, 10),
          role: a.requiredRole,
        })),
      );
    });
  });
task
  .command('run <id>')
  .option('--wait', 'run inside the API request and wait for the result', false)
  .action(async (id: string, o: { wait: boolean }) => {
    const r = await client().post<Json>(`/tasks/${id}/run`, { wait: o.wait });
    out(r, () =>
      console.log(
        o.wait
          ? `${r.task.key}: ${r.task.state}${waits(r.task) ? `, ${waits(r.task)}` : ''}`
          : `enqueued job ${r.job.id} for ${r.task.key} (follow with: factory logs ${id} --follow)`,
      ),
    );
    if (o.wait && !SUCCESS_STATES.has(r.task.state)) process.exitCode = EXIT.TASK_NOT_SUCCESSFUL;
  });
task
  .command('merge <id>')
  .description('Merge an APPROVED task into the project default branch (revalidates if the target moved)')
  .option('--wait', 'merge inside the API request and wait for the result', false)
  .action(async (id: string, o: { wait: boolean }) => {
    const r = await client().post<Json>(`/tasks/${id}/merge`, { wait: o.wait });
    out(r, () =>
      console.log(
        o.wait
          ? `${r.task.key}: ${r.task.state}`
          : `enqueued merge job ${r.job.id} for ${r.task.key} (follow with: factory logs ${id} --follow)`,
      ),
    );
    if (o.wait && !SUCCESS_STATES.has(r.task.state)) process.exitCode = EXIT.TASK_NOT_SUCCESSFUL;
  });
task
  .command('graph <file>')
  .description(
    'Create tasks with dependencies from a JSON file: {"tasks":[{"ref":"api",...,"dependsOn":["db"]}]}',
  )
  .requiredOption('--project <id>')
  .action(async (file: string, o: { project: string }) => {
    const body = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    const created = await client().post<Json[]>(`/projects/${o.project}/task-graph`, body);
    out(created, () =>
      table(created.map((c) => ({ ref: c.ref, key: c.task.key, state: c.task.state, id: c.task.id }))),
    );
  });
// ---------- knowledge ----------
const knowledge = program.command('knowledge').description('Project knowledge given to agents as context');
knowledge
  .command('list')
  .requiredOption('--project <id>')
  .addOption(new Option('--status <status>').choices(['active', 'proposed', 'archived']))
  .action(async (o: { project: string; status?: string }) => {
    const ks = await client().get<Json[]>(
      `/projects/${o.project}/knowledge${o.status ? `?status=${o.status}` : ''}`,
    );
    out(ks, () =>
      table(
        ks.map((k) => ({
          id: k.id,
          kind: k.kind,
          status: k.status,
          source: k.source,
          title: k.title,
          appliesTo: k.appliesTo.join(' '),
        })),
      ),
    );
  });
knowledge
  .command('add')
  .requiredOption('--project <id>')
  .addOption(
    new Option('--kind <kind>').choices(['convention', 'decision', 'skill', 'lesson']).makeOptionMandatory(),
  )
  .requiredOption('--title <text>')
  .requiredOption('--body <text>')
  .option('--applies-to <glob>', 'file glob (repeatable); default: whole project', collect, [])
  .option('--role <role>', 'agent role (repeatable); default: every role', collect, [])
  .action(
    async (o: {
      project: string;
      kind: string;
      title: string;
      body: string;
      appliesTo: string[];
      role: string[];
    }) => {
      const k = await client().post<Json>(`/projects/${o.project}/knowledge`, {
        kind: o.kind,
        title: o.title,
        body: o.body,
        appliesTo: o.appliesTo,
        roles: o.role,
      });
      out(k, () => console.log(`added ${k.kind} "${k.title}" (${k.id})`));
    },
  );
for (const [verb, status] of [
  ['approve', 'active'],
  ['archive', 'archived'],
] as const)
  knowledge
    .command(`${verb} <id>`)
    .description(
      verb === 'approve'
        ? 'Activate a proposed lesson so agents receive it'
        : 'Stop giving an entry to agents',
    )
    .option('--version <n>', 'the version you read; required once a proposed entry was edited', version)
    .action(async (id: string, o: { version?: number }) => {
      const k = await client().patch<Json>(`/knowledge/${id}`, { status, ...o });
      out(k, () => console.log(`${k.title}: ${k.status}`));
    });

knowledge
  .command('history <id>')
  .description('Every version of an entry, newest first')
  .action(async (id: string) => {
    const vs = await client().get<Json[]>(`/knowledge/${id}/versions`);
    out(vs, () => {
      for (const v of vs)
        console.log(
          `v${v.version}  ${v.createdAt}  ${v.author}${v.reason ? `  (${v.reason})` : ''}\n${v.content?.body ?? '(deleted)'}\n`,
        );
    });
  });
knowledge
  .command('review <project>')
  .description('Entries that may no longer be right, with the reason')
  .action(async (id: string) => {
    const items = await client().get<Json[]>(`/projects/${id}/knowledge-review`);
    out(items, () => {
      if (!items.length) console.log('nothing to review');
      for (const i of items) console.log(`${i.entry.title} (${i.entry.id}): ${i.reasons.join('; ')}`);
    });
  });
knowledge
  .command('confirm <id>')
  .description('Say that an entry is still right')
  .action(async (id: string) => {
    const k = await client().post<Json>(`/knowledge/${id}/confirm`);
    out(k, () => console.log(`${k.title}: confirmed`));
  });
knowledge
  .command('delete <id>')
  .description('Remove an entry and the text of all its versions, for good')
  .requiredOption('--yes', 'confirm: this cannot be undone')
  .action(async (id: string) => {
    const k = await client().delete<Json>(`/knowledge/${id}`);
    out(k, () => console.log(`${k.title}: deleted`));
  });
knowledge
  .command('given <executionId>')
  .description('The exact knowledge an execution was given')
  .action(async (id: string) => {
    const items = await client().get<Json[]>(`/executions/${id}/knowledge`);
    out(items, () => {
      for (const i of items) console.log(`${i.title} v${i.version ?? '?'}\n${i.body ?? `(${i.note})`}\n`);
    });
  });

program
  .command('cleanup')
  .description('Show what finished work left on disk, and remove it with --yes')
  .option('--workspaces <days>', 'remove workspaces of work finished this many days ago')
  .option('--logs <days>', 'remove logs of work finished this many days ago')
  .option('--yes', 'remove what is listed', false)
  .action(async (o: { workspaces?: string; logs?: string; yes: boolean }) => {
    const limits = {
      ...(o.workspaces ? { workspaceDays: o.workspaces } : {}),
      ...(o.logs ? { artifactDays: o.logs } : {}),
    };
    const plan = await client().get<Json>(`/housekeeping/plan?${new URLSearchParams(limits)}`);
    const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
    if (!o.yes || !plan.items.length)
      return out(plan, () => {
        for (const i of plan.items)
          console.log(`${i.kind.padEnd(10)} ${mb(i.bytes).padStart(10)}  ${i.what}`);
        for (const k of plan.kept) console.log(`kept       ${k.what}: ${k.reason}`);
        console.log(
          plan.items.length
            ? `${mb(plan.bytes)} in ${plan.items.length} folders. Remove them with --yes`
            : 'nothing to remove',
        );
      });
    const r = await client().post<Json>('/housekeeping/clean', { ...limits, token: plan.token });
    out(r, () => {
      console.log(`removed ${r.removed.length} folders, ${mb(r.bytes)}`);
      for (const f of r.failed) console.log(`not removed: ${f.path}: ${f.reason}`);
    });
    if (r.failed.length) process.exitCode = EXIT.ERROR;
  });
for (const [name, archived, text] of [
  ['archive', true, 'Put a project away: hidden and closed for new work, nothing is deleted'],
  ['restore', false, 'Take an archived project back'],
] as const)
  project
    .command(`${name} <id>`)
    .description(text)
    .action(async (id: string) => {
      const p = await client().post<Json>(`/projects/${id}/archive`, { archived });
      out(p, () => console.log(`${p.name}: ${p.archivedAt ? 'archived' : 'in use'}`));
    });

const skill = program.command('skill').description('Checked know-how for a kind of work');
skill.command('list <project>').action(async (id: string) => {
  const r = await client().get<Json>(`/projects/${id}/skills`);
  out(r, () => {
    table(
      r.skills.map((s: Json) => ({
        id: s.id,
        origin: s.origin,
        version: s.version,
        used: s.used ? `v${s.used.version} ${s.used.status}${s.update ? ' (newer available)' : ''}` : '',
        description: s.description,
      })),
    );
    for (const i of r.invalid) console.log(`not usable: ${i.reason}`);
  });
});
skill
  .command('use <project> <id>')
  .description('Give a skill to agents, or move to its newer version')
  .addOption(new Option('--origin <where>').choices(['factory', 'project']).default('factory'))
  .action(async (project: string, id: string, o: { origin: string }) => {
    const k = await client().post<Json>(`/projects/${project}/skills`, { id, origin: o.origin });
    out(k, () => console.log(`${k.title} v${k.skill.manifest.version} is in use (${k.id})`));
  });

project
  .command('instructions <id>')
  .description('Whether AGENTS.md and CLAUDE.md match the project knowledge')
  .option('--propose', 'create a task that brings them up to date', false)
  .action(async (id: string, o: { propose: boolean }) => {
    if (o.propose) return started(await client().post<Json>(`/projects/${id}/instructions`));
    const r = await client().get<Json>(`/projects/${id}/instructions`);
    out(r, () => {
      for (const f of r.files) console.log(`${f.path}: ${f.state}`);
    });
  });

program
  .command('prs')
  .description('Pull-request integration')
  .command('sync')
  .description('Advance tasks whose pull request was merged or closed on the host')
  .action(async () => {
    const changed = await client().post<Json[]>('/pull-requests/sync');
    out(changed, () =>
      changed.length
        ? table(changed.map((t) => ({ key: t.key, state: t.state, pr: t.pullRequestUrl })))
        : console.log('no pull request changed state'),
    );
  });
task.command('cancel <id>').action(async (id: string) => {
  const t = await client().post<Json>(`/tasks/${id}/cancel`);
  out(t, () => console.log(`${t.key}: ${t.state} (cancellation requested if running)`));
});
task
  .command('plan <id>')
  .description('Attach the operational plan a critical task needs, or approve it')
  .option('--file <path>', '{"steps": ..., "rollback": ..., "verification": ...}')
  .option('--approve <plan>', 'approve the plan with this id, as shown without options')
  .action(async (id: string, o: { file?: string; approve?: string }) => {
    let { task: t } = await client().get<Json>(`/tasks/${id}`);
    if (o.file)
      t = await client().put<Json>(`/tasks/${id}/operational-plan`, JSON.parse(readFileSync(o.file, 'utf8')));
    if (o.approve)
      t = await client().post<Json>(`/tasks/${id}/operational-plan/approve`, { plan: o.approve });
    out(t, () => {
      const p = t.operationalPlan;
      if (!p) return console.log(`${t.key} has no operational plan`);
      console.log(`Steps:\n${p.steps}\n\nVerification:\n${p.verification}\n\nRollback:\n${p.rollback}\n`);
      console.log(
        p.approvedAt
          ? `${t.key}: approved by ${p.approvedBy}`
          : `${t.key}: approve it with: factory task plan ${t.id} --approve ${p.id}`,
      );
    });
  });
task
  .command('planning')
  .description('Choose how a task is planned, before it runs')
  .argument('<id>')
  .addArgument(new Argument('<mode>').choices(PLANNING))
  .action(async (id: string, planning: string) => {
    const t = await client().put<Json>(`/tasks/${id}/planning`, { planning });
    out(t, () => console.log(`${t.key}: planning ${t.planning}`));
  });
task
  .command('criterion')
  .description('Say who checks an acceptance criterion: a person by hand, or the gates and the reviewer')
  .argument('<id>')
  .argument('<number>', 'which one, from 1 (see `task inspect`)', Number)
  .addArgument(new Argument('<by>').choices(['person', 'gates']))
  .action(async (id: string, criterion: number, by: string) => {
    const t = await client().put<Json>(`/tasks/${id}/criterion`, { criterion, person: by === 'person' });
    out(t, () => {
      t.acceptanceCriteria.forEach((c: string, i: number) => console.log(`${i + 1}. ${c}`));
      console.log('It counts from the next run.');
    });
  });
task
  .command('accept-tests <id>')
  .description('Accept the tests this change removed, skipped or weakened')
  .requiredOption('--reason <text>')
  .action(async (id: string, o: { reason: string }) => {
    const { task: before } = await client().get<Json>(`/tasks/${id}`);
    const t = await client().post<Json>(`/tasks/${id}/accept-tests`, {
      tests: before.weakenedTests,
      reason: o.reason,
    });
    out(t, () =>
      console.log(
        `${t.key}: accepted\n${before.weakenedTests.map((x: string) => `  ${x.replace(/#[0-9a-f]{12}(?:-\d+)?$/, '')}`).join('\n')}`,
      ),
    );
  });
task
  .command('retry <id>')
  .description(
    'Prepare a new run that begins with the problems that stopped the last one (starts it when the project has auto-run on)',
  )
  .option('--note <text>', 'direction for the implementer and the reviewer')
  .action(async (id: string, o: { note?: string }) => {
    const t = await client().post<Json>(`/tasks/${id}/retry`, { note: o.note });
    out(t, () =>
      console.log(
        `${t.key}: ${t.state} (run ${t.runNumber}); it starts by itself with auto-run on, otherwise: factory task run ${id}`,
      ),
    );
  });

// ---------- approvals ----------
const approvals = program.command('approvals').description('Human approval commands');
approvals
  .command('list')
  .addOption(
    new Option('--status <status>')
      .choices(['pending', 'approved', 'rejected', 'expired'])
      .default('pending'),
  )
  .action(async (o: { status: string }) => {
    const as = await client().get<Json[]>(`/approvals?status=${o.status}`);
    out(as, () =>
      table(
        as.map((a) => ({
          id: a.id,
          task: a.taskId,
          action: a.action,
          risk: a.risk,
          ref: a.boundRef,
          sha: a.boundSha.slice(0, 10),
          role: a.requiredRole,
          expires: a.expiresAt,
        })),
      ),
    );
  });
approvals
  .command('approve <id>')
  .option('--note <text>')
  .option('--merge', 'also enqueue the merge this approval authorises', false)
  .action(async (id: string, o: { note?: string; merge: boolean }) => {
    const a = await client().post<Json>(`/approvals/${id}/approve`, { note: o.note, merge: o.merge });
    out(a, () =>
      console.log(`approval ${a.id}: ${a.status} by ${a.decidedBy}${o.merge ? ' (merge enqueued)' : ''}`),
    );
  });
approvals
  .command('reject <id>')
  .option('--note <text>')
  .action(async (id: string, o: { note?: string }) => {
    const a = await client().post<Json>(`/approvals/${id}/reject`, { note: o.note });
    out(a, () => console.log(`approval ${a.id}: ${a.status} by ${a.decidedBy}`));
  });

// ---------- specifications (M8) ----------
const maintain = program
  .command('maintain')
  .description('Look after existing software: fixes, refactorings, updates, security patches, incidents');
const start = async (id: string, body: object) =>
  started(await client().post<Json>(`/projects/${id}/maintenance`, body));
for (const [name, workflow, description] of [
  ['bug <project>', 'bug-fix', 'Fix a bug; its test has to fail on the old code'],
  ['refactor <project>', 'refactoring', 'Change the structure; the same tests have to pass on the old code'],
] as const) {
  const c = maintain
    .command(name)
    .description(description)
    .requiredOption('--title <text>')
    .requiredOption('--description <text>')
    .option('--allow <glob>', 'allowed file glob (repeatable, at least one)', collect, []);
  if (workflow === 'bug-fix')
    c.option('--document <path>', 'log, stack trace or report (repeatable)', collect, []);
  c.action((id: string, o: Json) =>
    start(id, {
      workflow,
      title: o.title,
      description: o.description,
      allowedPaths: o.allow,
      ...(workflow === 'bug-fix' ? { documents: documents(o.document) } : {}),
    }),
  );
}
maintain
  .command('incident <project>')
  .description('Write an incident report from logs you supply')
  .requiredOption('--title <text>')
  .requiredOption('--description <text>', 'what you know: when, what was noticed, what was done')
  .option('--log <path>', 'log file (repeatable, at least one)', collect, [])
  .action((id: string, o: Json) =>
    start(id, {
      workflow: 'incident-report',
      title: o.title,
      description: o.description,
      documents: documents(o.log),
    }),
  );
maintain
  .command('outdated <project>')
  .description('Newer versions of the direct dependencies (asks registry.npmjs.org)')
  .action(async (id: string) => {
    const r = await client().get<Json>(`/projects/${id}/dependencies/outdated`);
    out(r, () => {
      table(r.packages);
      for (const n of r.notes) console.log(n);
    });
  });
const updates = (list: string[]) =>
  list.map((p) => {
    const at = p.lastIndexOf('@');
    return { name: p.slice(0, at), to: p.slice(at + 1) };
  });
maintain
  .command('update <project> <package@version...>')
  .description('Update packages that belong together, as one change')
  .action((id: string, packages: string[]) =>
    start(id, { workflow: 'dependency-update', packages: updates(packages) }),
  );
maintain
  .command('scan <project>')
  .description('Run every scanner on the base branch (package names go to api.osv.dev)')
  .action(async (id: string) => {
    const r = await client().post<Json>(`/projects/${id}/scan`);
    out(r, () => {
      table(
        r.findings.map(({ scan, severity, id: f, subject }: Json) => ({ scan, severity, id: f, subject })),
      );
      for (const p of r.problems) console.log(`${p.scan} did not run: ${p.reason}`);
      for (const n of [...r.notes, ...r.remarks]) console.log(n);
    });
    if (r.problems.length) process.exitCode = EXIT.TASK_NOT_SUCCESSFUL;
  });
maintain
  .command('patch <project>')
  .description('Fix one finding of `maintain scan`')
  .addOption(
    new Option('--scan <kind>')
      .choices(['dependencies', 'staticAnalysis', 'infrastructure'])
      .makeOptionMandatory(),
  )
  .requiredOption('--finding <id>')
  .requiredOption('--in <subject>', 'the package or file')
  .option('--to <version>', 'for a package: the version that fixes it')
  .option('--allow <glob>', 'further files the fix may touch (repeatable)', collect, [])
  .action((id: string, o: Json) =>
    start(id, {
      workflow: 'security-patch',
      finding: { scan: o.scan, id: o.finding, subject: o.in },
      ...(o.to ? { to: o.to } : {}),
      allowedPaths: o.allow,
    }),
  );

const spec = program
  .command('spec')
  .description('Specifications: an idea turned into requirements, decisions and a task graph by agents');

function printSpecification(d: Json) {
  const s = d.specification;
  console.log(`${s.key} ${s.title}  [${s.state}]  run ${s.runNumber}  (${s.id})`);
  if (s.outcome?.reason) console.log(`  ${s.outcome.reason}`);
  if (waits(s)) console.log(`  ${waits(s)} (try now: factory spec continue ${s.id})`);
  if (d.product) {
    console.log(`\nProblem: ${d.product.problem}\nVision: ${d.product.vision}`);
    console.log('\nRequirements:');
    for (const r of d.product.requirements)
      console.log(`  ${r.id.padEnd(7)} ${r.priority.padEnd(6)} ${r.statement}`);
    if (d.product.openQuestions.length)
      console.log(`\nOpen questions:\n${d.product.openQuestions.map((q: string) => `  - ${q}`).join('\n')}`);
  }
  if (d.decisions?.length) {
    console.log('\nDecisions:');
    for (const x of d.decisions)
      console.log(
        `  ${x.id.padEnd(5)} ${(x.status === 'covered' ? x.requirementIds.join(', ') : x.status === 'uncovered' ? 'IN NO REQUIREMENT' : 'not checked').padEnd(18)} ${x.question ? `${x.question} → ` : ''}${x.text.replaceAll('\n', ' ')}`,
      );
  }
  if (d.analysis?.findings.length) {
    console.log(`\nAnalysis (${d.analysis.verdict}):`);
    for (const f of d.analysis.findings)
      console.log(
        `  ${f.severity.padEnd(8)} ${f.kind.padEnd(11)} [${f.requirementIds.join(', ')}] ${f.description}`,
      );
  }
  if (d.design) {
    console.log(`\nDesign: ${d.design.summary}`);
    for (const a of d.design.decisions) console.log(`  ${a.id} ${a.title}: ${a.decision}`);
    console.log('\nTasks:');
    for (const t of d.design.tasks)
      console.log(
        `  ${t.ref.padEnd(16)} ${t.title}  [${t.requirementIds.join(', ')}]${t.dependsOn.length ? `  after ${t.dependsOn.join(', ')}` : ''}  scope ${t.allowedPaths.join(' ')}`,
      );
  }
  if (d.issues?.length)
    console.log(`\nValidation issues:\n${d.issues.map((i: Json) => `  - ${i.message}`).join('\n')}`);
  if (d.tasks?.length)
    console.log(`\nCreated tasks: ${d.tasks.map((t: Json) => `${t.key} (${t.state})`).join(', ')}`);
  if (s.edit)
    console.log(
      `\nEdited by ${s.edit.editedBy} (revision ${s.revision}, ${d.changes.length} change${d.changes.length === 1 ? '' : 's'})`,
    );
  if (s.state === 'REVIEW_PENDING')
    console.log(`\nApprove with: factory spec approve ${s.id}${s.edit ? ` --revision ${s.revision}` : ''}`);
}

const SPEC_DONE = new Set(['REVIEW_PENDING', 'APPROVED', 'REJECTED', 'FAILED', 'CANCELLED']);
async function waitForSpecification(id: string): Promise<Json> {
  let said = '';
  for (;;) {
    const d = await client().get<Json>(`/specifications/${id}`);
    if (SPEC_DONE.has(d.specification.state)) return d;
    const now = waits(d.specification);
    if (now && now !== said) console.error(`${d.specification.key} ${now}`);
    said = now;
    await new Promise((r) => setTimeout(r, 2_000));
  }
}

spec
  .command('create')
  .description('Start specification work for an idea (product manager → analyst → architect)')
  .requiredOption('--project <id>')
  .requiredOption('--title <text>')
  .option('--idea <text>', 'the idea, in plain words')
  .option('--idea-file <path>', 'read the idea from a file')
  .option('--document <path>', 'Markdown or text to start from (repeatable)', collect, [])
  .option('--issue <url>', 'GitHub issue to start from (repeatable)', collect, [])
  .option('--constraint <text>', 'something that must be respected (repeatable)', collect, [])
  .option('--assumption <text>', 'something taken as given (repeatable)', collect, [])
  .option('--question <text>', 'something still open (repeatable)', collect, [])
  .addOption(new Option('--author <provider>').choices(['codex', 'claude-code', 'mock']))
  .addOption(new Option('--critic <provider>').choices(['codex', 'claude-code', 'mock']))
  .addOption(
    new Option(
      '--design-review <when>',
      'a second provider reviews the design (auto: plans of more than 3 tasks)',
    )
      .choices(['auto', 'always', 'never'])
      .default('auto'),
  )
  .option('--wait', 'wait until it is ready for review (or failed)', false)
  .action(
    async (o: {
      project: string;
      title: string;
      idea?: string;
      ideaFile?: string;
      author?: string;
      critic?: string;
      document: string[];
      issue: string[];
      assumption: string[];
      constraint: string[];
      question: string[];
      designReview: string;
      wait: boolean;
    }) => {
      const idea = o.ideaFile ? readFileSync(o.ideaFile, 'utf8') : o.idea;
      const s = await client().post<Json>('/specifications', {
        projectId: o.project,
        title: o.title,
        ...(idea ? { idea } : {}),
        documents: documents(o.document),
        issues: o.issue,
        intake: { assumptions: o.assumption, constraints: o.constraint, openQuestions: o.question },
        ...(o.author ? { authorProvider: o.author } : {}),
        ...(o.critic ? { criticProvider: o.critic } : {}),
        designReview: o.designReview,
      });
      if (!o.wait) return out(s, () => console.log(`${s.key} queued (${s.id})`));
      const d = await waitForSpecification(s.id);
      out(d, () => printSpecification(d));
      if (d.specification.state !== 'REVIEW_PENDING') process.exitCode = EXIT.TASK_NOT_SUCCESSFUL;
    },
  );
spec
  .command('list')
  .option('--project <id>')
  .option('--state <state>')
  .action(async (o: { project?: string; state?: string }) => {
    const q = new URLSearchParams({
      ...(o.project ? { projectId: o.project } : {}),
      ...(o.state ? { state: o.state } : {}),
    });
    const ss = await client().get<Json[]>(`/specifications?${q}`);
    out(ss, () =>
      table(
        ss.map((s) => ({
          id: s.id,
          key: s.key,
          state: s.state,
          waits: waits(s),
          run: s.runNumber,
          title: s.title,
          tasks: s.createdTaskIds.length,
        })),
      ),
    );
  });
spec
  .command('show <id>')
  .description('Requirements, analysis, decisions, the planned tasks and validation result')
  .option('--wait', 'wait until it leaves DRAFTING', false)
  .action(async (id: string, o: { wait: boolean }) => {
    const d = o.wait ? await waitForSpecification(id) : await client().get<Json>(`/specifications/${id}`);
    out(d, () => printSpecification(d));
  });
spec
  .command('approve <id>')
  .description('Approve: creates the traced tasks (scheduled as usual) and activates the decisions')
  .option('--note <text>')
  .option('--revision <n>', 'the edit you approve; required once the specification was edited', version)
  .addOption(
    new Option('--planning <mode>', 'how its tasks are planned; the policy can require more')
      .choices(PLANNING)
      .default('auto'),
  )
  .action(async (id: string, o: { note?: string; revision?: number; planning: string }) => {
    const r = await client().post<Json>(`/specifications/${id}/approve`, {
      ...(o.note ? { note: o.note } : {}),
      ...(o.revision ? { revision: o.revision } : {}),
      planning: o.planning,
    });
    out(r, () =>
      console.log(
        `${r.specification.key} approved; tasks: ${r.tasks.map((t: Json) => `${t.task.key} (${t.task.state})`).join(', ')}`,
      ),
    );
  });
spec
  .command('design <id>')
  .description('The design as one Markdown document, or its OpenAPI description')
  .option('--openapi', 'print only the OpenAPI description', false)
  .action(async (id: string, o: { openapi: boolean }) => {
    const d = await client().get<Json>(`/specifications/${id}/design`);
    if (o.openapi && !d.openapi) throw new ApiError(404, 'NOT_FOUND', 'this design has no API');
    out(d, () => console.log(o.openapi ? JSON.stringify(d.openapi, null, 2) : d.markdown));
  });
spec
  .command('trace <id>')
  .description('Each requirement with its tasks, tests, review, approval and commit')
  .action(async (id: string) => {
    const t = await client().get<Json>(`/specifications/${id}/trace`);
    out(t, () => console.log(t.markdown));
  });
spec
  .command('export <id>')
  .description('Write the current version as JSON, to change it and load it with `spec edit`')
  .action(async (id: string) => {
    const d = await client().get<Json>(`/specifications/${id}`);
    if (!d.product || !d.design)
      throw new ApiError(400, 'VALIDATION_FAILED', `${d.specification.key} has no complete plan yet`);
    const { product, design, answers } = d;
    console.log(JSON.stringify({ revision: d.specification.revision, product, design, answers }, null, 2));
  });
spec
  .command('edit <id>')
  .description('Save a changed version (from `spec export`) while the specification waits for approval')
  .requiredOption('--file <path>')
  .action(async (id: string, o: { file: string }) => {
    const d = await client().put<Json>(
      `/specifications/${id}/edit`,
      JSON.parse(readFileSync(o.file, 'utf8')),
    );
    out(d, () => {
      const s = d.specification;
      console.log(`${s.key} revision ${s.revision}; changed from the agents' version:`);
      for (const c of d.changes) console.log(`  ${[c.area, c.id, c.field].filter(Boolean).join(' ')}`);
      if (d.issues.length)
        console.log(`Fix before approval:\n${d.issues.map((i: Json) => `  - ${i.message}`).join('\n')}`);
    });
  });
spec
  .command('check <id>')
  .description('Ask the analyst to check the edited version')
  .action(async (id: string) => {
    const s = await client().post<Json>(`/specifications/${id}/check`, {});
    out(s, () => console.log(`${s.key} revision ${s.revision}: check ${s.check.status}`));
  });
for (const verb of ['reject', 'rerun'] as const)
  spec
    .command(`${verb} <id>`)
    .description(
      verb === 'reject'
        ? 'Reject the specification'
        : 'Run it again; --note is passed to the agents as feedback',
    )
    .option('--note <text>')
    .action(async (id: string, o: { note?: string }) => {
      const s = await client().post<Json>(`/specifications/${id}/${verb}`, o.note ? { note: o.note } : {});
      out(s, () => console.log(`${s.key}: ${s.state} (run ${s.runNumber})`));
    });
spec
  .command('continue <id>')
  .description('Try again now instead of waiting until a usage limit ends')
  .action(async (id: string) => {
    const s = await client().post<Json>(`/specifications/${id}/continue`, {});
    out(s, () => console.log(`${s.key}: trying again`));
  });
spec.command('cancel <id>').action(async (id: string) => {
  const s = await client().post<Json>(`/specifications/${id}/cancel`, {});
  out(s, () => console.log(`${s.key}: ${s.state}`));
});

const settings = program.command('settings').description('Factory-wide settings');
settings
  .command('models')
  .description(
    'Model and effort per provider and mode, and where each value comes from (edit in the dashboard)',
  )
  .action(async () => {
    const v = await client().get<Json>('/settings/models');
    const source = (provider: string, mode: string | null, field: 'model' | 'effort') => {
      const at = (s: Json) => (mode ? s[provider]?.modes?.[mode]?.[field] : s[provider]?.[field]);
      return at(v.saved) ? 'saved' : at(v.environment) ? 'env' : null;
    };
    const rows: Json[] = [];
    for (const provider of ['claude-code', 'codex']) {
      const p = v.effective[provider] ?? {};
      for (const mode of [null, ...(v.modes as string[])]) {
        const own = mode ? p.modes?.[mode] : p;
        if (mode && !own) continue; // a mode without overrides uses the provider row
        const cell = (field: 'model' | 'effort') => {
          const value = own?.[field] ?? (mode ? p[field] : undefined);
          const from = source(provider, mode, field) ?? (mode && p[field] ? 'inherited' : null);
          return value ? `${value} (${from})` : 'provider default';
        };
        rows.push({ provider, mode: mode ?? 'all modes', model: cell('model'), effort: cell('effort') });
      }
    }
    out(v, () => {
      table(rows);
      if (v.updatedBy) console.log(`saved by ${v.updatedBy} at ${v.updatedAt} (version ${v.version})`);
    });
  });

// ---------- releases and staging ----------
const printReadiness = (checks: Json[]) =>
  console.log(
    checks
      .map((c) => `  ${c.status.padEnd(8)} ${c.check.padEnd(24)} ${c.detail.replace(/\n/g, ' ')}`)
      .join('\n'),
  );
const release = program.command('release').description('Prepare, approve and deploy versions of a project');
release
  .command('prepare')
  .description('Test the default branch once more and collect changelog, artifacts, SBOM and rollback plan')
  .requiredOption('--project <id>')
  .option('--version <x.y.z>', 'default: proposed from what changed')
  .option('--wait', 'wait until it is ready for a decision', false)
  .action(async (o: { project: string; version?: string; wait: boolean }) => {
    let r = await client().post<Json>(
      `/projects/${o.project}/releases`,
      o.version ? { version: o.version } : {},
    );
    while (o.wait && r.state === 'PREPARING') {
      await new Promise((ok) => setTimeout(ok, 2_000));
      r = await client().get<Json>(`/releases/${r.id}`);
    }
    out(r, () => {
      console.log(`${r.version} ${r.state} (${r.id})`);
      printReadiness(r.readiness);
    });
    if (o.wait && r.state !== 'REVIEW_PENDING') process.exitCode = EXIT.TASK_NOT_SUCCESSFUL;
  });
release
  .command('list')
  .requiredOption('--project <id>')
  .action(async (o: { project: string }) => {
    const rs = await client().get<Json[]>(`/projects/${o.project}/releases`);
    out(rs, () =>
      table(rs.map((r) => ({ id: r.id, version: r.version, state: r.state, commit: r.sha.slice(0, 10) }))),
    );
  });
release.command('show <id>').action(async (id: string) => {
  const r = await client().get<Json>(`/releases/${id}`);
  out(r, () => {
    console.log(`${r.version} ${r.state}\n\n${r.changelog}\n\nRollback:\n${r.rollback}\n\nReadiness:`);
    printReadiness(r.readiness);
    if (r.state === 'REVIEW_PENDING' || r.state === 'PUBLISHING')
      console.log(
        `\n${r.state === 'PUBLISHING' ? 'Finish publishing' : 'Approve'} it with: factory release approve ${r.id} --seen ${r.updatedAt}`,
      );
  });
});
release
  .command('edit <id>')
  .option('--version <x.y.z>')
  .option('--rollback <text>')
  .action(async (id: string, o: { version?: string; rollback?: string }) => {
    const r = await client().patch<Json>(`/releases/${id}`, o);
    out(r, () => console.log(`${r.version} saved`));
  });
release
  .command('approve <id>')
  .description('Release exactly what `release show` printed')
  .requiredOption('--seen <time>', 'as printed by `release show`; an edit made since is refused')
  .action(async (id: string, o: { seen: string }) => {
    const r = await client().post<Json>(`/releases/${id}/approve`, { seen: o.seen });
    out(r, () => console.log(`${r.version} ${r.state}`));
  });
release.command('reject <id>').action(async (id: string) => {
  const r = await client().post<Json>(`/releases/${id}/reject`, {});
  out(r, () => console.log(`${r.version} ${r.state}`));
});
release
  .command('deploy <id>')
  .description('Ask to deploy a release to a staging environment; it runs only after `deployment approve`')
  .requiredOption('--to <environment>')
  .action(async (id: string, o: { to: string }) => {
    const d = await client().post<Json>(`/releases/${id}/deployments`, { environment: o.to });
    out(d, () => {
      console.log(`deployment ${d.id} ${d.state}`);
      printReadiness(d.readiness);
    });
  });
const deployment = program.command('deployment').description('Staging deployments');
deployment
  .command('list')
  .requiredOption('--project <id>')
  .action(async (o: { project: string }) => {
    const ds = await client().get<Json[]>(`/projects/${o.project}/deployments`);
    out(ds, () =>
      table(
        ds.map((d) => ({ id: d.id, environment: d.environment, state: d.state, reason: d.reason ?? '' })),
      ),
    );
  });
for (const verb of ['approve', 'reject'] as const)
  deployment.command(`${verb} <id>`).action(async (id: string) => {
    const d = await client().post<Json>(`/deployments/${id}/${verb}`, {});
    out(d, () => console.log(`deployment to ${d.environment}: ${d.state}`));
  });

const prompts = program.command('prompts').description('The versioned texts agents are given (read-only)');
function version(v: string) {
  const n = Number(v.replace(/^v/, ''));
  if (!Number.isInteger(n) || n < 1) throw new Error(`expected a version number, got ${v}`);
  return n;
}
const promptVersion = (template: string, v?: number) =>
  client().get<Json>(`/prompts/${encodeURIComponent(template)}${v ? `?version=${v}` : ''}`);
prompts.command('list').action(async () => {
  const ps = await client().get<Json[]>('/prompts');
  out(ps, () =>
    table(
      ps.map((p) => ({
        template: p.template,
        version: p.version,
        status: p.status,
        author: p.author,
        checksum: p.checksum.slice(0, 12),
        description: p.description,
      })),
    ),
  );
});
prompts
  .command('show <template>')
  .description('Print one version (default: the active one)')
  .option('--version <n>', 'version number', version)
  .action(async (template: string, o: { version?: number }) => {
    const p = await promptVersion(template, o.version);
    out(p, () => console.log(`# ${p.template} v${p.version} (${p.status}) ${p.checksum}\n\n${p.content}`));
  });
prompts
  .command('diff <template> <from> <to>')
  .description('Compare two versions')
  .action(async (template: string, from: string, to: string) => {
    const [a, b] = await Promise.all([
      promptVersion(template, version(from)),
      promptVersion(template, version(to)),
    ]);
    const changes = lineDiff(a.content, b.content);
    out({ template, from: a.version, to: b.version, changes }, () =>
      console.log(changes.length ? changes.map((c) => `${c.op} ${c.line}`).join('\n') : 'no difference'),
    );
  });

program
  .command('roles')
  .description('The agent organization: each role, what it may do and what it returns')
  .action(async () => {
    const rs = await client().get<Json[]>('/roles');
    out(rs, () =>
      table(
        rs.map((r) => ({
          role: r.id,
          modes: r.modes.join(' '),
          sandbox: r.sandbox,
          output: r.output,
          description: r.description,
        })),
      ),
    );
  });

// ---------- metrics and causes ----------
const metricValue = (value: number | null, unit: string) => {
  if (value === null) return '–';
  if (unit === 'ratio') return `${(value * 100).toFixed(0)}%`;
  if (unit === 'usd') return `$${value.toFixed(2)}`;
  if (unit === 'ms') {
    const min = value / 60_000;
    if (min < 60) return `${min.toFixed(1)} min`;
    return min < 2_880 ? `${(min / 60).toFixed(1)} h` : `${(min / 1_440).toFixed(1)} d`;
  }
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
};
const metricRows = (metrics: Json[]) =>
  metrics.map((m) => ({
    metric: m.id,
    value: metricValue(m.value, m.unit),
    n: m.n,
    tasks: m.tasks,
    note: m.coverage?.total > m.coverage?.known ? `${m.coverage.known} of ${m.coverage.total} reported` : '',
  }));
program
  .command('metrics')
  .description('Outcome metrics of the factory, with sample sizes (see docs/metrics.md)')
  .option('--project <id>')
  .option('--provider <id>')
  .option('--mode <mode>')
  .option('--role <role>')
  .option('--kind <kind>')
  .option('--risk <level>')
  .option('--model <name>')
  .option('--effort <level>')
  .option('--prompt <template@version>')
  .option('--from <time>', 'ISO time, inclusive')
  .option('--to <time>', 'ISO time, exclusive')
  .option('--by <dimension>', 'the same metrics for each project, provider, mode, …')
  .option('--bucket <size>', 'add a trend: day, week or month')
  .action(async (o: Record<string, string>) => {
    const query = new URLSearchParams(o).toString();
    const report = await client().get<Json>(`/metrics/outcomes${query ? `?${query}` : ''}`);
    out(report, () => {
      table(metricRows(report.metrics));
      for (const s of report.slices ?? []) {
        console.log(`\n${o.by}: ${s.label}`);
        table(metricRows(s.metrics));
      }
      for (const m of o.bucket ? report.metrics : []) {
        const points = (m.trend ?? []).map(
          (p: Json) => `${p.from.slice(0, 10)} ${metricValue(p.value, m.unit)} (n=${p.n})`,
        );
        console.log(`\n${m.id}: ${points.join(', ') || 'no data'}`);
      }
      const left = Object.entries(report.separate as Record<string, number>).filter(([, n]) => n);
      if (left.length) console.log(`\nCounted apart: ${left.map(([k, n]) => `${k} ${n}`).join(', ')}`);
    });
  });

const patterns = program.command('patterns').description('Problems that come back across tasks');
const printPatterns = (list: Json[]) =>
  out(list, () => {
    if (!list.length) return console.log('No patterns.');
    for (const p of list) {
      console.log(`\n${p.title} [${p.detector}, ${p.confidence} confidence, ${p.status}]\n  ${p.summary}`);
      const price = p.size.costUsd === null ? 'no price reported' : `$${p.size.costUsd.toFixed(2)} reported`;
      console.log(`  ${p.size.tasks} tasks, ${p.size.executions} executions, ${price}  (${p.id})`);
      if (p.dismissReason) console.log(`  dismissed by ${p.dismissedBy}: ${p.dismissReason}`);
    }
  });
patterns
  .command('list')
  .option('--project <id>')
  .action(async (o) => {
    const q = o.project ? `?project=${encodeURIComponent(o.project)}` : '';
    printPatterns(await client().get<Json[]>(`/patterns${q}`));
  });
patterns
  .command('analyze')
  .description('Look for recurring problems now; no agent is asked and no quota is used')
  .option('--project <id>')
  .option('--days <n>', 'only tasks created in this many days')
  .action(async (o) => {
    const body = {
      ...(o.project ? { project: o.project } : {}),
      ...(o.days ? { days: Number(o.days) } : {}),
    };
    printPatterns(await client().post<Json[]>('/patterns/analyze', body));
  });
patterns
  .command('dismiss <id>')
  .requiredOption('--reason <text>', 'why this is not worth acting on')
  .action(async (id: string, o) => {
    await client().post<Json>(`/patterns/${encodeURIComponent(id)}/dismiss`, { reason: o.reason });
    console.log('Dismissed.');
  });

const improve = program.command('improve').description('Proposed changes to prompts and rules');
const improvementPath = (id: string) => `/improvements/${encodeURIComponent(id)}`;
const printProposal = (p: Json) =>
  out(p, () => {
    console.log(`${p.title}  [${p.state}]  ${p.id}`);
    console.log(`changes ${p.target} (written against version ${p.baseVersion}), by ${p.author}`);
    if (p.stale) console.log('The template has since changed: write the proposal against the new text.');
    if (p.pattern) console.log(`because: ${p.pattern.title} (${p.pattern.id})`);
    if (p.hypothesis) console.log(`hypothesis: ${p.hypothesis}`);
    if (p.metric && p.expected)
      console.log(`expected: ${p.metric} to ${p.expected.direction} by ${p.expected.by}`);
    if (p.risks) console.log(`risks: ${p.risks}`);
    if (p.rollback) console.log(`rollback: ${p.rollback}`);
    if (p.stateReason) console.log(`reason: ${p.stateReason}`);
    if (p.missing?.length) console.log(`before it can be tried it needs ${p.missing.join(', ')}`);
    if (p.diff) console.log(`\n${p.diff}`);
  });
improve.command('list').action(async () => {
  const list = await client().get<Json[]>('/improvements');
  out(list, () => {
    if (!list.length) return console.log('No proposals.');
    table(list.map((p) => ({ id: p.id, state: p.state, target: p.target, by: p.author, title: p.title })));
  });
});
improve.command('show <id>').action(async (id: string) => {
  printProposal(await client().get<Json>(improvementPath(id)));
});
improve
  .command('create')
  .description('Propose a new text for a prompt or rule template')
  .requiredOption('--target <template>', 'e.g. mode.implement or rule.context')
  .requiredOption('--content <file>', 'a file with the whole new text')
  .requiredOption('--title <text>')
  .option('--pattern <id>', 'the pattern that motivates it')
  .option('--hypothesis <text>')
  .option('--metric <id>', 'the metric expected to move')
  .addOption(new Option('--direction <direction>').choices(['increase', 'decrease']))
  .option('--by <n>', 'how much it is expected to move')
  .option('--risks <text>')
  .option('--rollback <text>')
  .action(async (o) => {
    printProposal(
      await client().post<Json>('/improvements', {
        target: o.target,
        content: readFileSync(o.content, 'utf8').replace(/\n$/, ''),
        title: o.title,
        ...(o.pattern ? { patternId: o.pattern } : {}),
        ...(o.hypothesis ? { hypothesis: o.hypothesis } : {}),
        ...(o.metric ? { metric: o.metric } : {}),
        ...(o.direction && o.by ? { expected: { direction: o.direction, by: Number(o.by) } } : {}),
        ...(o.risks ? { risks: o.risks } : {}),
        ...(o.rollback ? { rollback: o.rollback } : {}),
      }),
    );
  });
improve
  .command('draft <patternId>')
  .description('Have one agent draft a proposal for a pattern (uses quota)')
  .requiredOption('--target <template>')
  .action(async (patternId: string, o) => {
    printProposal(await client().post<Json>('/improvements/draft', { patternId, target: o.target }));
  });
improve
  .command('reject <id>')
  .requiredOption('--reason <text>')
  .action(async (id: string, o) => {
    printProposal(await client().post<Json>(`${improvementPath(id)}/reject`, { reason: o.reason }));
  });

interface ExperimentRow {
  run: { id: string; split: string; status: string; dataset: string; version: string };
  decision: { outcome: string; failedLimits: string[]; why: string } | null;
  differences: string[];
  passed: boolean;
}
improve
  .command('experiments <id>')
  .description('What the experiments of a proposal show')
  .action(async (id: string) => {
    const list = await client().get<ExperimentRow[]>(`${improvementPath(id)}/experiments`);
    out(list, () => {
      if (!list.length) return console.log('No experiments.');
      for (const e of list) {
        const r = e.run;
        console.log(`${r.split}  ${r.status}  ${r.dataset}@${r.version}  run ${r.id}`);
        console.log(`  changed: ${e.differences.join('; ')}`);
        if (e.decision) console.log(`  ${e.decision.outcome}: ${e.decision.why}`);
        for (const limit of e.decision?.failedLimits ?? []) console.log(`  FAILS: ${limit}`);
        if (e.passed) console.log('  This experiment supports promotion.');
      }
    });
  });
improve
  .command('experiment <id> <dataset>')
  .description('Run baseline and candidate on <name>@<version>. Uses quota within the budget given.')
  .addOption(new Option('--split <split>').choices(['dev', 'held-out']).makeOptionMandatory())
  .requiredOption('--implementer <provider>')
  .requiredOption('--reviewer <provider>')
  .requiredOption('--usd <amount>', 'money limit; Codex reports none, its tokens limit it')
  .requiredOption('--tokens <provider=count>', 'token limit per provider (repeatable)', collect, [])
  .requiredOption('--executions <count>', 'limit of agent executions')
  .requiredOption('--minutes <count>', 'limit of agent and check time')
  .option('--repetitions <n>', 'attempts per case and variant', '1')
  .option('--case <id>', 'only this case (repeatable)', collect, [])
  .option('--metric <metric>', 'pass_rate, repair_cycles, executions or cost', 'pass_rate')
  .option('--min <n>', 'smallest improvement worth having', '0.1')
  .option('--max-cost-increase <fraction>', 'how much more an attempt may cost', '0.25')
  .action(async (id: string, ref: string, o: Json) => {
    datasetRef(ref);
    const [dataset, version] = ref.split('@');
    const run = await client().post<{ id: string }>(`${improvementPath(id)}/experiments`, {
      split: o.split,
      dataset,
      version,
      implementer: o.implementer,
      reviewer: o.reviewer,
      repetitions: Number(o.repetitions),
      ...(o.case.length ? { cases: o.case } : {}),
      budget: {
        usd: Number(o.usd),
        tokens: Object.fromEntries(
          (o.tokens as string[]).map((t) => [t.split('=')[0], Number(t.split('=')[1])]),
        ),
        executions: Number(o.executions),
        minutes: Number(o.minutes),
      },
      rule: {
        metric: o.metric,
        minImprovement: Number(o.min),
        maxCostIncrease: Number(o.maxCostIncrease),
      },
    });
    out(run, () => console.log(`started run ${run.id}; follow it with: factory improve experiments ${id}`));
  });
improve
  .command('approve <id>')
  .description('Approve the exact text, on the evidence of its held-out experiment')
  .action(async (id: string) => {
    printProposal(await client().post<Json>(`${improvementPath(id)}/approve`));
  });
improve
  .command('promote <id>')
  .description('Make an approved text the active version for new runs')
  .action(async (id: string) => {
    const done = await client().post<{ template: string; version: number }>(`${improvementPath(id)}/promote`);
    out(done, () => console.log(`${done.template} is now version ${done.version}`));
  });

const causes = program.command('causes').description('Why a task failed or was sent back');
const causesPath = (taskId: string) => `/tasks/${encodeURIComponent(taskId)}/causes`;
const printCauses = (r: Json) =>
  out(r, () => {
    table(
      r.items.map((i: Json) => ({
        item: i.id,
        run: i.runNumber,
        cycle: i.cycle,
        cause: i.cause,
        by: i.source,
        what: String(i.text).replace(/\s+/g, ' ').slice(0, 80),
      })),
    );
    for (const c of r.recurring)
      console.log(`Recurring: ${c.cause}, ${c.occurrences} times in ${c.runs} run(s) ${c.files.join(' ')}`);
  });
causes
  .command('show <taskId>')
  .description('Causes of every failed gate, blocking finding and failed run')
  .action(async (taskId: string) => {
    printCauses(await client().get<Json>(causesPath(taskId)));
  });
causes
  .command('set <taskId> <itemId> <cause>')
  .description('Correct a cause; what the rule said stays on record')
  .option('--note <text>')
  .action(async (taskId: string, itemId: string, cause: string, o: { note?: string }) => {
    printCauses(await client().post<Json>(causesPath(taskId), { itemId, cause, note: o.note }));
  });
causes
  .command('suggest <taskId>')
  .description('Ask an agent about the items no rule covers (uses quota)')
  .action(async (taskId: string) => {
    printCauses(await client().post<Json>(`${causesPath(taskId)}/suggest`));
  });

// ---------- evaluations ----------
const evaluations = program.command('eval').description('Benchmark datasets and evaluation runs');
const datasetRef = (ref: string) => {
  const [name, version, more] = ref.split('@');
  if (!name || !version || more !== undefined)
    throw new ApiError(400, 'VALIDATION_FAILED', `expected <dataset>@<version>, e.g. factory-core@v1`);
  return `/evaluations/datasets/${encodeURIComponent(name)}/${encodeURIComponent(version)}`;
};
evaluations
  .command('datasets')
  .description('Datasets and their versions')
  .action(async () => {
    const ds = await client().get<Json[]>('/evaluations/datasets');
    out(ds, () => {
      table(
        ds.map((d) => ({
          dataset: `${d.name}@${d.version}`,
          cases: d.cases,
          'held out': d.splits['held-out'] ?? 0,
          state: d.problem ? 'cannot be used' : d.checksum ? 'published' : 'draft',
        })),
      );
      for (const d of ds) if (d.problem) console.log(`${d.name}@${d.version}: ${d.problem}`);
    });
  });
evaluations
  .command('validate <dataset> [cases...]')
  .description('Check cases of <name>@<version>: hidden checks fail before the work and pass on the solution')
  .action(async (ref: string, only: string[]) => {
    const path = datasetRef(ref);
    const ids = (await client().get<Json>(path)).items.map((c: Json) => c.id as string) as string[];
    const missing = only.filter((id) => !ids.includes(id));
    if (missing.length) throw new ApiError(404, 'NOT_FOUND', `no such case: ${missing.join(', ')}`);
    const queue = only.length ? [...new Set(only)] : ids;
    const total = queue.length;
    const results: Json[] = [];
    const next = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        const r = await client().post<Json>(`${path}/cases/${encodeURIComponent(id)}/validate`);
        results.push(r);
        if (!asJson())
          console.log(
            [`${r.valid ? '✔' : '✘'} ${r.id}`, ...r.problems.map((p: string) => `    ${p}`)].join('\n'),
          );
      }
    };
    await Promise.all([next(), next(), next()]);
    const invalid = results.filter((r) => !r.valid).length;
    out({ valid: total > 0 && !invalid, results }, () =>
      console.log(total ? `${total - invalid} of ${total} cases are valid` : 'the dataset has no cases'),
    );
    if (invalid || !total) process.exitCode = EXIT.VALIDATION;
  });

evaluations
  .command('replay <taskId>')
  .description('Make a private dev dataset from a completed task, to try a proposal on past work')
  .action(async (taskId: string) => {
    const made = await client().post<Json>(`/evaluations/replay/${encodeURIComponent(taskId)}`);
    out(made, () => console.log(`${made.dataset}@${made.version} (case ${made.caseId})`));
  });

const runPath = (id: string) => `/evaluations/runs/${encodeURIComponent(id)}`;
const rangeText = (r: Json | null, unit = '') =>
  r
    ? `${unit}${+r.low.toFixed(2)} – ${unit}${+r.high.toFixed(2)} (likely ${unit}${+r.expected.toFixed(2)})`
    : 'unknown';
const printEstimate = (e: Json) => {
  console.log(`Attempts: ${e.attempts}, executions: ${rangeText(e.executions as Json)}`);
  for (const [provider, r] of Object.entries(e.tokens))
    console.log(`${provider} tokens: ${rangeText(r as Json | null)}`);
  console.log(
    `Money: ${rangeText(e.usd, '$')}; time: ${e.minutes ? `${rangeText(e.minutes)} minutes` : 'unknown'}`,
  );
  for (const note of e.notes) console.log(`Note: ${note}`);
};
/** `name=implementer[/reviewer]`, with optional `:model` after each provider. */
const parseVariant = (text: string) => {
  const m = /^([a-z0-9-]+)=([\w-]+)(?::([^/@]+))?(?:\/([\w-]+)(?::([^@]+))?)?$/.exec(text);
  if (!m) throw new Error(`--variant ${text}: use name=implementer[:model][/reviewer[:model]]`);
  const [, name, implementer, model, reviewer, reviewModel] = m;
  const models = {
    ...(model ? { [implementer!]: { model } } : {}),
    ...(reviewer && reviewModel ? { [reviewer]: { model: reviewModel } } : {}),
  };
  return { name, implementer, ...(reviewer ? { reviewer } : {}), models };
};

const reviewRules = (variants: Array<ReturnType<typeof parseVariant>>, without: string[]) => {
  const unknown = without.filter((name) => !variants.some((v) => v.name === name));
  if (unknown.length) throw new Error(`--without-adr-0017: no variant ${unknown.join(', ')}`);
  return variants.map((v) =>
    without.includes(v.name!) ? { ...v, reviewRules: 'before-adr-0017' as const } : v,
  );
};

evaluations
  .command('run <dataset>')
  .description('Show the estimate, ask, then start a run. Uses quota unless every variant is the mock.')
  .requiredOption('--variant <spec>', 'name=implementer[:model][/reviewer[:model]] (repeatable)', collect, [])
  .requiredOption('--usd <amount>', 'money limit; Codex reports none, its tokens limit it')
  .requiredOption('--tokens <provider=count>', 'token limit per provider (repeatable)', collect, [])
  .requiredOption('--executions <count>', 'limit of agent executions')
  .requiredOption('--minutes <count>', 'limit of agent and check time')
  .option('--repetitions <n>', 'attempts per case and variant', '1')
  .option('--split <split>', 'dev or held-out')
  .option('--case <id>', 'only this case (repeatable)', collect, [])
  .option('--judge <provider>', 'also ask an AI about each case rubric; reported apart, never scored')
  .option(
    '--without-adr-0017 <variant>',
    'this variant reviews without the severity rubric and earlier reviews, to measure them',
    collect,
    [],
  )
  .option('--yes', 'start without asking')
  .action(async (ref: string, o: Json) => {
    datasetRef(ref);
    const [dataset, version] = ref.split('@');
    const body = {
      dataset,
      version,
      variants: reviewRules((o.variant as string[]).map(parseVariant), o.withoutAdr0017 as string[]),
      repetitions: Number(o.repetitions),
      ...(o.split ? { split: o.split } : {}),
      ...(o.case.length ? { cases: o.case } : {}),
      ...(o.judge ? { judge: o.judge } : {}),
      budget: {
        usd: Number(o.usd),
        tokens: Object.fromEntries(
          (o.tokens as string[]).map((t) => [t.split('=')[0], Number(t.split('=')[1])]),
        ),
        executions: Number(o.executions),
        minutes: Number(o.minutes),
      },
    };
    const estimate = await client().post<Json>('/evaluations/estimate', body);
    if (!o.yes) {
      printEstimate(estimate);
      console.log(
        `Limits: $${o.usd}, ${(o.tokens as string[]).join(', ')}, ${o.executions} executions, ${o.minutes} minutes`,
      );
      if (!process.stdin.isTTY) throw new Error('not started: pass --yes to start without a question');
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      const answer = await rl.question('Start this run? [y/N] ');
      rl.close();
      if (!/^y(es)?$/i.test(answer.trim())) return void console.log('Not started.');
    }
    const run = await client().post<Json>('/evaluations/runs', body);
    out(run, () => console.log(`Started ${run.id}. Follow it with: factory eval status ${run.id}`));
  });
evaluations
  .command('runs')
  .description('Benchmark runs, newest first')
  .action(async () => {
    const runs = await client().get<Json>('/evaluations/runs');
    out(runs, () =>
      table(
        runs.map((r: Json) => ({
          id: r.id,
          dataset: `${r.dataset}@${r.version}`,
          status: r.status,
          started: r.createdAt,
          reason: r.stopReason ?? '',
        })),
      ),
    );
  });
evaluations
  .command('status <id>')
  .description('Where a run stands and what it has used')
  .action(async (id: string) => {
    const r = await client().get<Json>(runPath(id));
    out(r, () => {
      console.log(`${r.run.status}${r.run.stopReason ? ` (${r.run.stopReason})` : ''}`);
      console.log(
        `scored ${r.progress.scored}, not scored ${r.progress.notScored}, pending ${r.progress.pending}`,
      );
      console.log(
        `used $${r.used.usd.toFixed(2)}, ${r.used.executions} executions, ${JSON.stringify(r.used.tokens)} tokens`,
      );
    });
  });
evaluations
  .command('cancel <id>')
  .description('Stop a run; what was scored stays')
  .action(async (id: string) => {
    const run = await client().post<Json>(`${runPath(id)}/cancel`);
    out(run, () => console.log('cancelled'));
  });
evaluations
  .command('report <id>')
  .description('The report as Markdown (or JSON with --json)')
  .action(async (id: string) => {
    const r = await client().get<Json>(`${runPath(id)}/report${asJson() ? '' : '?format=markdown'}`);
    out(r, () => console.log(r.markdown));
  });

// ---------- logs ----------
program
  .command('logs <taskId>')
  .description('Show the audit trail of a task (optionally follow live events)')
  .option('--follow', 'stream live events (Ctrl-C to stop)', false)
  .option('--limit <n>', 'number of past events', '200')
  .action(async (taskId: string, o: { follow: boolean; limit: string }) => {
    const events = await client().get<Json[]>(`/audit?taskId=${taskId}&limit=${Number(o.limit) || 200}`);
    const print = (e: Json) =>
      asJson()
        ? console.log(JSON.stringify(e))
        : console.log(
            `${e.at}  ${String(e.type).padEnd(28)} ${e.actor.padEnd(14)} ${e.type === 'task.transitioned' ? `${e.payload.from} → ${e.payload.to}: ${e.payload.reason}` : e.type === 'agent.event' ? `${e.payload.event?.type} ${e.payload.event?.text ?? e.payload.event?.command ?? e.payload.event?.path ?? ''}`.slice(0, 160) : JSON.stringify(e.payload).slice(0, 160)}`,
          );
    events.forEach(print);
    if (o.follow) await client().follow(`/events?taskId=${taskId}`, print);
  });

program.exitOverride();
try {
  await program.parseAsync(process.argv);
} catch (e) {
  if (e instanceof ApiError) {
    if (asJson())
      console.error(JSON.stringify({ error: { code: e.code, message: e.message, details: e.details } }));
    else console.error(`error [${e.code}]: ${e.message}`);
    process.exitCode = e.exitCode;
  } else if ((e as { code?: string }).code?.startsWith('commander.')) {
    const code = (e as { code: string }).code;
    process.exitCode =
      code === 'commander.helpDisplayed' || code === 'commander.version' ? EXIT.OK : EXIT.VALIDATION;
  } else {
    console.error(`error: ${(e as Error).message}`);
    process.exitCode = EXIT.ERROR;
  }
}
