import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_QUALITY, NO_EXTRA, type GateCommandSpec, type Quality } from '@factory/contracts';
import {
  MockAgentProvider,
  mockConfirmAll,
  mockPlan,
  mockSpecification,
  type MockScript,
} from '@factory/mock-provider';
import {
  DEFAULT_ORCHESTRATOR_CONFIG,
  DeliveryWorkflow,
  type DeliveryDeps,
  EventBus,
  FactoryService,
  InMemoryFactoryStore,
  Orchestrator,
  ProviderRegistry,
  SpecificationWorkflow,
  type FactoryStore,
  type OrchestratorConfig,
} from '@factory/orchestration';
import { WorkspaceManager, git, type PullRequestHost } from '@factory/workspace-manager';

export const CORRECT_MATH =
  'export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n';
export const BUGGY_MATH =
  'export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a + b; }\n';
export const MULTIPLY_TEST =
  "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { multiply } from '../src/math.js';\ntest('multiply', () => { assert.equal(multiply(2, 3), 6); assert.equal(multiply(-2, 4), -8); });\n";

/** A tiny real git repository used as the factory's target project. */
export async function createTinyRepo(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'tiny-repo-'));
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, 'test'));
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      { name: 'tiny', type: 'module', private: true, scripts: { test: 'node --test' } },
      null,
      2,
    ),
  );
  writeFileSync(join(dir, 'src/math.js'), 'export function add(a, b) { return a + b; }\n');
  writeFileSync(
    join(dir, 'test/add.test.js'),
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/math.js';\ntest('add', () => assert.equal(add(2, 3), 5));\n",
  );
  writeFileSync(join(dir, 'CLAUDE.md'), '# tiny\n');
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['add', '.']);
  await git(dir, [
    '-c',
    'user.name=human',
    '-c',
    'user.email=h@example.com',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'initial',
  ]);
  return dir;
}

export const approve = (ac: string[]) => ({
  verdict: 'approved',
  findings: [],
  requirementsValidated: ac,
  remainingRisks: [],
});
export const changesRequired = (file = 'src/math.js') => ({
  verdict: 'changes_required',
  findings: [
    {
      id: 'FINDING-001',
      severity: 'high',
      category: 'correctness',
      file,
      lineStart: 2,
      description: 'multiply adds instead of multiplying',
      evidence: 'multiply(2,3) returns 5',
      recommendation: 'use *',
    },
  ],
  requirementsValidated: [],
  remainingRisks: [],
});
export const implReport = (summary = 'implemented multiply') => ({
  summary,
  testsAddedOrUpdated: ['test/multiply.test.js'],
  remainingIssues: [],
});

export interface Harness {
  repo: string;
  remote: string | null;
  store: FactoryStore;
  service: FactoryService;
  orchestrator: Orchestrator;
  implementer: MockAgentProvider;
  reviewer: MockAgentProvider;
  bus: EventBus;
  artifactRoot: string;
  projectId: string;
  specifications: SpecificationWorkflow;
  delivery: DeliveryWorkflow;
  workspaceRoot: string;
}

export async function createHarness(opts: {
  implement: MockScript;
  review: MockScript;
  config?: Partial<OrchestratorConfig>;
  store?: FactoryStore;
  /** Script for planning executions on either provider (default: a plan touching src/math.js). */
  plan?: (...args: [...Parameters<MockScript>, provider: 'codex' | 'claude-code']) => ReturnType<MockScript>;
  sandbox?: { mode: 'container' | 'host'; image?: string; setup?: string[]; services?: object[] };
  /** Default: the factory's, except that the risk policy only advises (most tests are not about it). */
  quality?: Partial<Quality>;
  gates?: GateCommandSpec[];
  /** Script for specification executions on either provider (default: schema-valid mock output). */
  specify?: (
    ...args: [...Parameters<MockScript>, provider: 'codex' | 'claude-code']
  ) => ReturnType<MockScript>;
  budget?: { usd?: number; tokens?: number };
  /** Script for verification executions (default: confirm every finding). */
  verify?: (
    ...args: [...Parameters<MockScript>, provider: 'codex' | 'claude-code']
  ) => ReturnType<MockScript>;
  /** Add a bare repository as `origin` (pushed with main) before the project is created. */
  withRemote?: boolean;
  integration?: { mode: 'local-merge' | 'pull-request'; remote?: string; draft?: boolean };
  pullRequests?: PullRequestHost;
  delivery?: Pick<DeliveryDeps, 'docker' | 'probe' | 'probeEveryMs'>;
}): Promise<Harness> {
  const repo = await createTinyRepo();
  let remote: string | null = null;
  if (opts.withRemote) {
    remote = mkdtempSync(join(tmpdir(), 'remote-'));
    await git(remote, ['init', '-q', '--bare', '-b', 'main']);
    await git(repo, ['remote', 'add', 'origin', remote]);
    await git(repo, ['push', '-q', 'origin', 'main']);
  }
  // Two deterministic stand-ins registered under the real provider ids so routing/cross-review logic is exercised.
  // Planning executions get a default plan unless the test scripts them (opts.plan).
  const withPlan =
    (script: MockScript, provider: 'codex' | 'claude-code'): MockScript =>
    (req, i) =>
      req.mode === 'plan'
        ? (opts.plan?.(req, i, provider) ?? { structuredOutput: mockPlan(['src/math.js']) })
        : req.mode === 'verify'
          ? (opts.verify?.(req, i, provider) ?? { structuredOutput: mockConfirmAll(req) })
          : req.mode === 'specify'
            ? (opts.specify?.(req, i, provider) ?? { structuredOutput: mockSpecification(req) })
            : script(req, i);
  const implementer = new MockAgentProvider(withPlan(opts.implement, 'codex'), { id: 'codex' });
  const reviewer = new MockAgentProvider(withPlan(opts.review, 'claude-code'), { id: 'claude-code' });
  const store = opts.store ?? new InMemoryFactoryStore();
  const bus = new EventBus();
  const providers = new ProviderRegistry([implementer, reviewer]);
  const artifactRoot = mkdtempSync(join(tmpdir(), 'artifacts-'));
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'workspaces-'));
  const workspaces = new WorkspaceManager(workspaceRoot);
  const config: OrchestratorConfig = {
    ...DEFAULT_ORCHESTRATOR_CONFIG,
    providerPreference: ['codex', 'claude-code'],
    executionTimeoutMs: 10_000,
    ...opts.config,
  };
  const orchestrator = new Orchestrator({
    store,
    providers,
    workspaces,
    bus,
    artifactRoot,
    ...(opts.pullRequests ? { pullRequests: opts.pullRequests } : {}),
    config,
  });
  const specifications = new SpecificationWorkflow({
    store,
    providers,
    workspaces,
    bus,
    artifactRoot,
    config,
  });
  const service = new FactoryService(store, orchestrator, providers, bus, specifications);
  const delivery = new DeliveryWorkflow({ store, workspaces, bus, artifactRoot, ...opts.delivery });
  const project = await service.createProject(
    {
      name: 'Tiny Repo',
      repositoryPath: repo,
      defaultBranch: 'main',
      gates: opts.gates ?? [{ gate: 'D', name: 'node-test', argv: ['node', '--test'], timeoutMs: 60_000 }],
      ...(opts.integration ? { integration: opts.integration } : {}),
      ...(opts.budget ? { budget: opts.budget } : {}),
      // Gates run on the host unless a test asks for the container sandbox (Docker may be absent in CI).
      sandbox: opts.sandbox ?? { mode: 'host' },
      quality: { ...DEFAULT_QUALITY, risk: { mode: 'advise', extra: NO_EXTRA }, ...opts.quality },
    },
    'test',
  );
  return {
    repo,
    remote,
    store,
    service,
    orchestrator,
    implementer,
    reviewer,
    bus,
    artifactRoot,
    projectId: project.id,
    delivery,
    specifications,
    workspaceRoot,
  };
}

export const multiplyTask = (projectId: string, extra: Record<string, unknown> = {}) => ({
  projectId,
  title: 'Add multiply',
  objective: 'Add multiply(a, b) to src/math.js with tests',
  acceptanceCriteria: ['multiply(2,3) === 6', 'negative numbers are handled'],
  allowedPaths: ['src/**', 'test/**'],
  ...extra,
});
