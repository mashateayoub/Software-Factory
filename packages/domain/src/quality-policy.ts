import type {
  Integration,
  OperationalPlan,
  PlanningMode,
  Quality,
  RiskLevel,
  RiskRequirement,
  ScanKind,
  Scanners,
  TestMatrixEntry,
  TestType,
} from '@factory/contracts';

/**
 * What the factory itself asks for at each risk level. A project's policy can add to it, never remove:
 * the two are joined, so a project setting cannot express less.
 */
export const FACTORY_RISK_REQUIREMENTS: Readonly<Record<RiskLevel, RiskRequirement>> = {
  low: { tests: [], scans: [], operationalPlan: false },
  medium: { tests: [], scans: [], operationalPlan: false },
  high: { tests: ['integration'], scans: ['dependencies', 'staticAnalysis'], operationalPlan: false },
  critical: { tests: ['integration'], scans: ['dependencies', 'staticAnalysis'], operationalPlan: true },
};

const DEPTH = { none: 0, single: 1, dual: 2 } as const;
type Planning = keyof typeof DEPTH;
/** The least planning a risk level needs while a project enforces the policy. */
const LEAST_PLANNING: Readonly<Record<RiskLevel, Planning>> = {
  low: 'none',
  medium: 'none',
  high: 'none',
  critical: 'dual',
};

/** How a task is planned: `auto` follows its risk, and no choice goes below what an enforced policy needs. */
export function planningFor(
  task: { risk: RiskLevel; planning: PlanningMode },
  quality: Quality,
  dualFrom: 'medium' | 'high' | 'critical' = 'high',
): Planning {
  const levels: readonly RiskLevel[] = ['low', 'medium', 'high', 'critical'];
  const chosen =
    task.planning === 'auto'
      ? levels.indexOf(task.risk) >= levels.indexOf(dualFrom)
        ? 'dual'
        : 'none'
      : task.planning;
  const least = quality.risk.mode === 'enforce' ? LEAST_PLANNING[task.risk] : 'none';
  return DEPTH[chosen] >= DEPTH[least] ? chosen : least;
}

const union = <T>(a: readonly T[], b: readonly T[]) => [...new Set([...a, ...b])];

export function riskRequirement(risk: RiskLevel, quality: Quality): RiskRequirement {
  const own = FACTORY_RISK_REQUIREMENTS[risk];
  const extra = quality.risk.extra[risk];
  return {
    tests: union(own.tests, extra.tests),
    scans: union(own.scans, extra.scans),
    operationalPlan: own.operationalPlan || extra.operationalPlan,
  };
}

const SCAN_NAMES: Record<ScanKind, string> = {
  dependencies: 'dependency scan',
  staticAnalysis: 'code scan',
  infrastructure: 'infrastructure scan',
};

export interface Unmet {
  code: 'test' | 'scan' | 'operational-plan';
  message: string;
}

/** What a task's risk level requires and its project or task does not have. Empty when all is in place. */
export function unmetRequirements(
  task: { risk: RiskLevel; operationalPlan: OperationalPlan | null },
  project: {
    quality: Quality;
    scanners: Scanners;
    gates: ReadonlyArray<{ gate: string; type?: TestType | undefined }>;
  },
): Unmet[] {
  const need = riskRequirement(task.risk, project.quality);
  const out: Unmet[] = [];
  for (const t of need.tests)
    if (!project.gates.some((g) => g.gate === 'D' && g.type === t))
      out.push({
        code: 'test',
        message: `${task.risk} risk needs ${/^[aei]/.test(t) ? 'an' : 'a'} ${t} test command (gate D, type ${t})`,
      });
  for (const s of need.scans)
    if (project.scanners[s].mode !== 'block')
      out.push({ code: 'scan', message: `${task.risk} risk needs the ${SCAN_NAMES[s]} set to block` });
  if (need.operationalPlan && !task.operationalPlan?.approvedAt)
    out.push({
      code: 'operational-plan',
      message: task.operationalPlan
        ? `${task.risk} risk needs its operational plan approved by a person`
        : `${task.risk} risk needs an operational plan with a rollback, approved by a person`,
    });
  return out;
}

/** Types a person marked as required that no gate command covers. */
export const uncoveredTestTypes = (
  matrix: readonly TestMatrixEntry[],
  gates: ReadonlyArray<{ gate: string; type?: TestType | undefined }>,
): TestType[] =>
  matrix
    .filter((m) => m.required && !gates.some((g) => g.gate === 'D' && g.type === m.type))
    .map((m) => m.type);

/** The files that say what a project is built with. */
export const STACK_FILES =
  /(?:^|\/)(?:package\.json|pyproject\.toml|requirements[\w.-]*\.txt|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(?:\.kts)?|Dockerfile|schema\.prisma)$/;

export interface StackProposal {
  languages: string[];
  frameworks: string[];
  matrix: TestMatrixEntry[];
}

/** The kinds of test a project needs, judged from its files. A person confirms or changes it. */
export function proposeTestMatrix(
  files: ReadonlyArray<{ path: string; text: string }>,
  paths: readonly string[],
): StackProposal {
  const has = (re: RegExp) => paths.some((p) => re.test(p) && !p.split('/').includes('node_modules'));
  const deps = new Set<string>();
  let python = '';
  for (const f of files) {
    if (f.path.endsWith('package.json'))
      try {
        const p = JSON.parse(f.text) as Record<string, Record<string, string> | undefined>;
        for (const k of ['dependencies', 'devDependencies', 'peerDependencies'])
          for (const d of Object.keys(p[k] ?? {})) deps.add(d);
      } catch {
        /* an unreadable manifest tells nothing */
      }
    else if (/\.(?:toml|txt)$/.test(f.path)) python += `\n${f.text.toLowerCase()}`;
    else if (f.path.endsWith('go.mod'))
      for (const m of f.text.matchAll(/^\s*(?:require\s+)?([\w.-]+\.[\w./-]+) v/gm)) deps.add(m[1]!);
  }
  const uses = (...names: string[]) =>
    names.some((n) => deps.has(n) || new RegExp(`(?:^|["'\\s])${n}(?:[\\s"'=<>~!\\[]|$)`, 'm').test(python));
  const goUses = (part: string) => [...deps].some((d) => d.includes(part));

  const languages = [
    ...(has(/\.(?:ts|tsx)$/) ? ['TypeScript'] : has(/\.(?:js|jsx|mjs|cjs)$/) ? ['JavaScript'] : []),
    ...(has(/\.py$/) ? ['Python'] : []),
    ...(has(/\.go$/) ? ['Go'] : []),
  ];
  const ui = uses('react', 'vue', 'svelte', '@angular/core', 'next', 'nuxt');
  const api =
    uses('express', 'fastify', '@nestjs/core', 'koa', 'hono', 'next', 'fastapi', 'flask', 'django') ||
    ['gin-gonic/gin', 'labstack/echo', 'go-chi/chi', 'gorilla/mux', 'gofiber/fiber'].some(goUses);
  const database =
    uses(
      'prisma',
      '@prisma/client',
      'pg',
      'mysql2',
      'mongodb',
      'mongoose',
      'typeorm',
      'drizzle-orm',
      'sequelize',
      'sqlalchemy',
      'psycopg2',
      'psycopg',
      'django',
    ) || ['jackc/pgx', 'lib/pq', 'gorm.io/gorm', 'go-sql-driver'].some(goUses);
  const migrations = has(/(?:^|\/)(?:migrations|alembic)\//);
  const contract = has(/(?:^|\/)(?:openapi|swagger)[\w.-]*\.(?:ya?ml|json)$/) || has(/\.(?:proto|graphql)$/);
  const frameworks = [
    ...[
      'react',
      'next',
      'vue',
      'svelte',
      '@nestjs/core',
      'express',
      'fastify',
      'fastapi',
      'flask',
      'django',
    ].filter((n) => uses(n)),
    ...['gin-gonic/gin', 'labstack/echo', 'go-chi/chi'].filter(goUses),
  ];
  const entry = (type: TestType, required: boolean, reason: string): TestMatrixEntry => ({
    type,
    required,
    reason,
  });
  return {
    languages,
    frameworks,
    matrix: [
      entry('unit', true, 'Every project: its own logic, fast and without outside services'),
      ...(api || database
        ? [
            entry(
              'integration',
              true,
              api && database ? 'It has an API and a database' : api ? 'It has an API' : 'It uses a database',
            ),
          ]
        : []),
      ...(contract ? [entry('contract', true, 'It publishes an API description that callers rely on')] : []),
      ...(migrations ? [entry('migration', true, 'It changes a database schema')] : []),
      ...(ui
        ? [
            entry('end-to-end', true, 'People use it through a user interface'),
            entry('accessibility', false, 'It has a user interface'),
          ]
        : []),
      ...(api ? [entry('security', false, 'It answers requests from outside')] : []),
    ],
  };
}

/** What tests the result of a merge, in words for the settings and `factory doctor`. */
export function mergedResults(p: {
  integration: Pick<Integration, 'mode' | 'requiredChecks'>;
  gates: ReadonlyArray<{ gate: string }>;
}): { tested: boolean; detail: string } {
  const { mode, requiredChecks } = p.integration;
  if (mode === 'pull-request' && requiredChecks.length)
    return { tested: true, detail: `tested by the pull request checks ${requiredChecks.join(', ')}` };
  if (!p.gates.some((g) => g.gate === 'D'))
    return {
      tested: false,
      detail:
        mode === 'pull-request'
          ? 'nothing tests merged results: add a test command or a required check'
          : 'nothing tests merged results: add a test command',
    };
  return {
    tested: true,
    detail:
      mode === 'pull-request'
        ? 'no required check: the factory runs the quality gates after each merge, before the task completes'
        : 'the quality gates run on the merged result before it is published',
  };
}
