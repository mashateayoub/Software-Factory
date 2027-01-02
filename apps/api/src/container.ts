import { mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProviderId } from '@factory/contracts';
import { ClaudeCodeProvider } from '@factory/claude-provider';
import { CodexProvider } from '@factory/codex-provider';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import { EvaluationService } from '@factory/evaluation';
import { DEMO_MOCK_SCRIPT, MockAgentProvider, applyingAuthor } from '@factory/mock-provider';
import {
  DEFAULT_ORCHESTRATOR_CONFIG,
  EventBus,
  FactoryService,
  JobWorker,
  EvaluationRunner,
  Orchestrator,
  ProviderRegistry,
  Analyst,
  Experiments,
  Improvements,
  Insights,
  DeliveryWorkflow,
  MaintenanceWorkflow,
  IntakeWorkflow,
  ProjectMemory,
  Housekeeping,
  DEFAULT_CLEANUP,
  SpecificationWorkflow,
  makeEvent,
  type FactoryStore,
  type OrchestratorConfig,
  replayTask,
} from '@factory/orchestration';
import { ContainerLauncher, type AgentProvider } from '@factory/provider-sdk';
import { modelSettingsFromEnv } from './model-settings.js';
import { GhCliPullRequestHost, WorkspaceManager, type PullRequestHost } from '@factory/workspace-manager';

export interface Container {
  prisma: PrismaClient | null;
  config: OrchestratorConfig;
  store: FactoryStore;
  bus: EventBus;
  providers: ProviderRegistry;
  orchestrator: Orchestrator;
  service: FactoryService;
  delivery: DeliveryWorkflow;
  maintenance: MaintenanceWorkflow;
  intake: IntakeWorkflow;
  memory: ProjectMemory;
  housekeeping: Housekeeping;
  evaluations: EvaluationService;
  benchmarks: EvaluationRunner;
  insights: Insights;
  improvements: Improvements;
  experiments: Experiments;
  replay: (taskId: string) => ReturnType<typeof replayTask>;
  worker: JobWorker;
  close(): Promise<void>;
}

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

/** Default roles: Claude Code implements (and authors specifications), Codex reviews (and critiques them). */
export const DEFAULT_IMPLEMENTER_PREFERENCE: ProviderId[] = ['claude-code', 'codex'];
export const DEFAULT_REVIEWER_PREFERENCE: ProviderId[] = ['codex', 'claude-code'];

/**
 * A routing preference from the environment, e.g. `codex,claude-code`. An invalid value stops startup
 * instead of being ignored. The mock provider is never a routing choice: it runs only when a task
 * requests it explicitly.
 */
export function preferenceFromEnv(
  name: string,
  value: string | undefined,
  fallback: ProviderId[],
): ProviderId[] {
  if (value === undefined || value.trim() === '') return fallback;
  const order = value.split(',').map((s) => s.trim());
  const bad = order.filter((p) => p !== 'codex' && p !== 'claude-code');
  if (bad.length || new Set(order).size !== order.length)
    throw new Error(`${name} must list codex and/or claude-code once each, comma-separated (got "${value}")`);
  return order as ProviderId[];
}

/**
 * Where agent CLIs run: on this machine in their own sandboxes (default), or each execution in a
 * container of its own (ADR 0026). An unknown value stops startup instead of meaning "host".
 */
export function agentLauncher(
  env: NodeJS.ProcessEnv,
  store: FactoryStore,
  bus: EventBus,
): ContainerLauncher | null {
  const mode = env.FACTORY_AGENT_SANDBOX?.trim() || 'host';
  if (mode === 'host') return null;
  if (mode !== 'container')
    throw new Error(`FACTORY_AGENT_SANDBOX must be host or container (got "${mode}")`);
  const allowedHosts = (env.FACTORY_AGENT_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const bad = allowedHosts.filter((h) => !/^(?=.*[a-z])[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(h));
  if (bad.length)
    throw new Error(
      `FACTORY_AGENT_ALLOWED_HOSTS must list host names, without * or ports: ${bad.join(', ')}`,
    );
  // Adapters hand files to the CLI through here; in a container TMPDIR names a folder Docker can mount.
  mkdirSync(tmpdir(), { recursive: true });
  return new ContainerLauncher({
    image: env.FACTORY_AGENT_IMAGE ?? 'software-factory-agent:local',
    seccompProfile: fileURLToPath(new URL('../../../docker/agent/seccomp.json', import.meta.url)),
    home: resolve(env.FACTORY_AGENT_HOME ?? join(homedir(), '.config/software-factory/agents')),
    allowedHosts,
    onBlocked: async ({ request, provider, hosts }) => {
      const e = makeEvent(
        'agent.network.blocked',
        {
          projectId: request.projectId,
          ...(request.taskId ? { taskId: request.taskId } : {}),
          executionId: request.executionId,
          correlationId: request.correlationId,
        },
        'factory',
        { provider, hosts },
      );
      await store.appendAudit(e);
      bus.publish(e);
    },
  });
}

/** Composition root: the only place that knows concrete adapters and the database. */
export function createContainer(
  env: NodeJS.ProcessEnv = process.env,
  overrides: { store?: FactoryStore; providers?: AgentProvider[]; pullRequests?: PullRequestHost } = {},
): Container {
  const prisma = overrides.store ? null : new PrismaClient();
  const store = overrides.store ?? new PrismaFactoryStore(prisma!);
  const bus = new EventBus();
  const launcher = agentLauncher(env, store, bus);
  const where = launcher ? { launcher } : {};
  const enabled = (env.FACTORY_PROVIDERS ?? 'codex,claude-code,mock')
    .split(',')
    .map((s) => s.trim()) as ProviderId[];
  const adapters: AgentProvider[] =
    overrides.providers ??
    (
      [
        enabled.includes('codex') ? new CodexProvider(where) : null,
        enabled.includes('claude-code') ? new ClaudeCodeProvider(where) : null,
        enabled.includes('mock') ? new MockAgentProvider(DEMO_MOCK_SCRIPT) : null,
      ] as Array<AgentProvider | null>
    ).filter((p): p is AgentProvider => p !== null);
  const providers = new ProviderRegistry(adapters);
  const autonomy = num(env.FACTORY_AUTONOMY_LEVEL, 2);
  const workspaces = new WorkspaceManager(resolve(env.FACTORY_WORKSPACE_ROOT ?? './var/workspaces'));
  const artifactRoot = resolve(env.FACTORY_ARTIFACT_ROOT ?? './var/artifacts');
  const config: OrchestratorConfig = {
    ...DEFAULT_ORCHESTRATOR_CONFIG,
    autonomyLevel: (autonomy >= 0 && autonomy <= 4 ? autonomy : 2) as 0 | 1 | 2 | 3 | 4,
    // The mock provider is never a routing fallback: it runs only when a task requests it explicitly.
    providerPreference: preferenceFromEnv(
      'FACTORY_IMPLEMENTER_PREFERENCE',
      env.FACTORY_IMPLEMENTER_PREFERENCE,
      DEFAULT_IMPLEMENTER_PREFERENCE,
    ),
    reviewerPreference: preferenceFromEnv(
      'FACTORY_REVIEWER_PREFERENCE',
      env.FACTORY_REVIEWER_PREFERENCE,
      DEFAULT_REVIEWER_PREFERENCE,
    ),
    executionTimeoutMs: num(env.FACTORY_EXECUTION_TIMEOUT_MS, DEFAULT_ORCHESTRATOR_CONFIG.executionTimeoutMs),
    ...(env.FACTORY_MAX_BUDGET_USD ? { maxBudgetUsdPerExecution: Number(env.FACTORY_MAX_BUDGET_USD) } : {}),
    modelSettings: modelSettingsFromEnv(env),
  };
  const github = new GhCliPullRequestHost({
    ...(env.FACTORY_GH_PATH ? { ghPath: env.FACTORY_GH_PATH } : {}),
  });
  const orchestrator = new Orchestrator({
    store,
    providers,
    workspaces,
    bus,
    artifactRoot,
    pullRequests: overrides.pullRequests ?? github,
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
  const service = new FactoryService(store, orchestrator, providers, bus, specifications, (url) =>
    github.readIssue(url),
  );
  const delivery = new DeliveryWorkflow({ store, workspaces, bus, artifactRoot });
  const memory = new ProjectMemory({
    store,
    service,
    bus,
    skillsDir: resolve(env.FACTORY_SKILLS_DIR ?? fileURLToPath(new URL('../../../skills', import.meta.url))),
  });
  const housekeeping = new Housekeeping({
    store,
    bus,
    workspaceRoot: workspaces.root,
    artifactRoot,
    defaults: {
      workspaceDays: num(env.FACTORY_KEEP_WORKSPACES_DAYS, DEFAULT_CLEANUP.workspaceDays),
      artifactDays: num(env.FACTORY_KEEP_ARTIFACTS_DAYS, DEFAULT_CLEANUP.artifactDays),
    },
  });
  const datasetsDir = resolve(
    env.FACTORY_EVALUATIONS_DIR ?? fileURLToPath(new URL('../../../evaluations/datasets', import.meta.url)),
  );
  // Not under the artifacts: housekeeping removes those, and these hold copies of project code.
  const replayDir = resolve(env.FACTORY_REPLAY_DIR ?? join(artifactRoot, '..', 'replay-datasets'));
  const evaluations = new EvaluationService({
    datasetsDir,
    replayDir,
    scratchDir: join(workspaces.root, '.evaluations'),
  });
  const benchmarks = new EvaluationRunner({
    store,
    datasetsDir,
    replayDir,
    scratchDir: join(workspaces.root, '.evaluations', 'runs'),
    artifactRoot,
    providers,
    scripted: applyingAuthor,
    config,
  });
  const analyst = new Analyst({ store, providers, bus, artifactRoot, config });
  const insights = new Insights({ store, bus, analyst });
  const improvements = new Improvements(store, analyst);
  const experiments = new Experiments(store, benchmarks, improvements);
  const replay = (taskId: string) =>
    replayTask({ store, replayDir, check: { scratchRoot: join(workspaces.root, '.evaluations') } }, taskId);
  const intake = new IntakeWorkflow({ service, artifactRoot });
  const maintenance = new MaintenanceWorkflow({ store, service, artifactRoot });
  const worker = new JobWorker(store, orchestrator, {
    concurrency: num(env.FACTORY_MAX_PARALLEL_EXECUTIONS, 2),
    specifications,
    delivery,
    evaluations: benchmarks,
  });
  return {
    prisma,
    config,
    store,
    bus,
    providers,
    orchestrator,
    service,
    delivery,
    maintenance,
    intake,
    memory,
    housekeeping,
    evaluations,
    benchmarks,
    insights,
    improvements,
    experiments,
    replay,
    worker,
    async close() {
      await worker.stop();
      await prisma?.$disconnect();
    },
  };
}
