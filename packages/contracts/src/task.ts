import { z } from 'zod';
import { DEFAULT_DELIVERY, DeliverySchema } from './delivery.js';
import { DEFAULT_QUALITY, QualitySchema, TestReportSchema, TestTypeSchema } from './quality.js';
import { AgentRoleSchema, IdSchema, ProviderIdSchema, RiskLevelSchema } from './common.js';

export const TASK_STATES = [
  'DRAFT',
  'SPECIFIED',
  'PLANNED',
  'READY',
  'ASSIGNED',
  'EXECUTING',
  'VALIDATING',
  'REVIEWING',
  'REWORK_REQUIRED',
  'APPROVAL_PENDING',
  'APPROVED',
  'MERGING',
  'MERGED',
  'COMPLETED',
  'BLOCKED',
  'FAILED',
  'CANCELLED',
  'PAUSED',
  'TIMED_OUT',
  'BUDGET_EXHAUSTED',
  'POLICY_VIOLATION',
  'MERGE_CONFLICT',
] as const;
export const TaskStateSchema = z.enum(TASK_STATES);
export type TaskState = z.infer<typeof TaskStateSchema>;

export const TaskKindSchema = z.enum(['feature', 'fix', 'refactor', 'security', 'docs', 'test']);
export type TaskKind = z.infer<typeof TaskKindSchema>;

/** A shell-free command: argv[0] is the executable. */
export const CommandSpecSchema = z.object({
  name: z.string().min(1),
  argv: z.array(z.string()).min(1),
  timeoutMs: z.number().int().positive().default(300_000),
});
export type CommandSpec = z.infer<typeof CommandSpecSchema>;

export const IntegrationSchema = z
  .object({
    /** local-merge: the factory merges into the local default branch. pull-request: it pushes the branch and opens a PR; a human merges on the host. */
    mode: z.enum(['local-merge', 'pull-request']).default('local-merge'),
    remote: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,100}$/)
      .default('origin'),
    draft: z.boolean().default(true),
    /** Checks on the pull request that must pass before the task completes (names as on the host). */
    requiredChecks: z.array(z.string().min(1).max(200)).max(50).default([]),
  })
  .default({ mode: 'local-merge', remote: 'origin', draft: true, requiredChecks: [] });
export type Integration = z.infer<typeof IntegrationSchema>;

/**
 * Planning before implementation. auto: dual independent planning for high/critical risk, none otherwise.
 * single: the implementer plans first. dual: implementer and reviewer providers plan independently.
 */
export const PlanningModeSchema = z.enum(['auto', 'none', 'single', 'dual']);
export type PlanningMode = z.infer<typeof PlanningModeSchema>;

export const SchedulingSchema = z
  .object({
    /** Start READY tasks automatically (including dependents released when prerequisites complete). */
    autoRun: z.boolean().default(false),
  })
  .default({ autoRun: false });
export type Scheduling = z.infer<typeof SchedulingSchema>;

/** Project ceilings on reported provider usage; new executions stop once one is reached. */
export const BudgetSchema = z
  .object({
    usd: z.number().positive().optional(),
    tokens: z.number().int().positive().optional(),
  })
  .default({});
export type Budget = z.infer<typeof BudgetSchema>;

const EnvSchema = z.record(z.string().regex(/^[A-Za-z_]\w{0,99}$/), z.string().max(4_000));
/** What the gate container sets for itself. */
const OWN_ENV = ['HOME', 'PATH', 'CI', 'FORCE_COLOR'];

/**
 * A service the gate commands can use, e.g. a database: a throwaway container on a network that has only
 * the services and the gates, without internet. Started fresh for each run of the gates.
 */
export const GateServiceSchema = z.object({
  /** Also the host name the commands reach it by. */
  name: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/, 'a lower-case name such as "db"'),
  image: z.string().regex(/^[\w./:@-]{1,200}$/),
  /** Never root. Images whose files belong to a user of their own need that one, e.g. 70:70 for postgres:16-alpine. */
  user: z
    .string()
    .regex(/^[1-9]\d{0,8}(:[1-9]\d{0,8})?$/, 'numbers of a user and group other than root, e.g. 70:70')
    .optional(),
  /** Settings of the service. The container lives for one run: use throwaway passwords, never real ones. */
  env: EnvSchema.default({}),
  command: z.array(z.string().min(1)).min(1).optional(),
  /** Run inside the service until it succeeds; the gates start after that. */
  ready: z.array(z.string().min(1)).min(1),
  readyTimeoutSeconds: z.number().int().min(1).max(600).default(60),
  memoryMb: z.number().int().min(64).max(65_536).default(512),
  /** What the gate commands get to reach it, e.g. DATABASE_URL. */
  gateEnv: EnvSchema.default({}).refine((e) => !OWN_ENV.some((k) => k in e), `not ${OWN_ENV.join(', ')}`),
});
export type GateService = z.infer<typeof GateServiceSchema>;

const twice = (all: string[]) => all.find((x, i) => all.indexOf(x) !== i);
export const GateServicesSchema = z
  .array(GateServiceSchema)
  .max(5)
  .superRefine((all, ctx) => {
    const name = twice(all.map((s) => s.name));
    if (name) ctx.addIssue({ code: 'custom', message: `two services are named ${name}` });
    const variable = twice(all.flatMap((s) => Object.keys(s.gateEnv)));
    if (variable) ctx.addIssue({ code: 'custom', message: `two services set ${variable}` });
  });

/**
 * Where quality-gate commands run. `container` (default): a throwaway container with no network,
 * a read-only view of the worktree and resource limits. `host`: explicit opt-out, no isolation.
 */
export const SandboxSchema = z
  .object({
    mode: z.enum(['container', 'host']).default('container'),
    image: z
      .string()
      .regex(/^[\w./:@-]{1,200}$/)
      .default('node:20-bookworm'),
    /** Run with network before the gates (e.g. ["npm","ci"]); the network is removed afterwards. */
    setup: z.array(z.string().min(1)).min(1).optional(),
    memoryMb: z.number().int().min(256).max(65_536).default(2048),
    cpus: z.number().min(0.5).max(64).default(2),
    pidsLimit: z.number().int().min(64).max(65_536).default(512),
    /** An update that leaves them out does not change them. */
    services: GateServicesSchema.optional(),
  })
  .default({ mode: 'container', image: 'node:20-bookworm', memoryMb: 2048, cpus: 2, pidsLimit: 512 });
export type Sandbox = z.infer<typeof SandboxSchema>;

export const ScannerSeveritySchema = z.enum(['low', 'medium', 'high', 'critical']);
export type ScannerSeverity = z.infer<typeof ScannerSeveritySchema>;

export const ScannerSettingSchema = z.object({
  mode: z.enum(['off', 'warn', 'block']),
  /** Findings below this are counted but neither warn nor block. */
  minSeverity: ScannerSeveritySchema,
});
export type ScannerSetting = z.infer<typeof ScannerSettingSchema>;

export const InfrastructureScannerSchema = ScannerSettingSchema.extend({
  /**
   * Build the images a change defines and scan the result, instead of the base images named in the
   * Dockerfile. Off unless a person turns it on: `docker build` runs the instructions an agent wrote, as
   * root in a build container with a network, before anyone approved them. An update that leaves it out
   * does not change it.
   */
  buildImages: z.boolean().optional(),
});

/**
 * Security scans of each change, beyond the built-in secret scan (gate E). Off by default, because the
 * dependency scan sends package names and versions to api.osv.dev. No inner defaults: an update must
 * say both, so a section left out can never be reset silently.
 */
const OFF = { mode: 'off', minSeverity: 'high' } as const;
export const ScannersSchema = z
  .object({
    dependencies: ScannerSettingSchema,
    staticAnalysis: ScannerSettingSchema,
    /** Dockerfiles, Compose, Kubernetes, Terraform, and the images they build or name. */
    infrastructure: InfrastructureScannerSchema,
  })
  .default({ dependencies: OFF, staticAnalysis: OFF, infrastructure: OFF });
/** Settings stored before the infrastructure scan existed have it off. */
export const StoredScannersSchema = ScannersSchema.unwrap().extend({
  infrastructure: InfrastructureScannerSchema.default(OFF),
});
export type Scanners = z.infer<typeof ScannersSchema>;

/** A quality-gate command. Test commands can say what they test and where they leave their results. */
export const GateCommandSchema = CommandSpecSchema.extend({
  gate: z.enum(['C', 'D', 'E']),
  type: TestTypeSchema.optional(),
  report: TestReportSchema.optional(),
  /** lcov file with the coverage of this run. */
  coverage: z.string().min(1).max(300).optional(),
  /** Files or directories to keep as evidence (screenshots, traces). */
  artifacts: z.array(z.string().min(1).max(300)).max(10).optional(),
});

export type GateCommandSpec = z.infer<typeof GateCommandSchema>;

export const ProjectCreateSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(10_000).default(''),
  repositoryPath: z.string().min(1).describe('Absolute path to a local git repository the factory may use'),
  defaultBranch: z.string().min(1).default('main'),
  gates: z
    .array(GateCommandSchema)
    .default([])
    .describe('Deterministic quality-gate commands run in each task worktree'),
  integration: IntegrationSchema.describe('How approved work reaches the default branch'),
  scheduling: SchedulingSchema,
  budget: BudgetSchema,
  sandbox: SandboxSchema,
  scanners: ScannersSchema,
  quality: QualitySchema.default(DEFAULT_QUALITY),
  delivery: DeliverySchema.default(DEFAULT_DELIVERY),
});

/**
 * PATCH body: only the sections present are changed. Uses the schemas without their defaults,
 * because a default inside .optional() would silently reset sections the caller did not send.
 */
export const ProjectUpdateSchema = z
  .object({
    scheduling: SchedulingSchema.unwrap().optional(),
    budget: BudgetSchema.unwrap().optional(),
    sandbox: SandboxSchema.unwrap().optional(),
    scanners: ScannersSchema.unwrap().optional(),
    gates: z.array(GateCommandSchema).optional(),
    integration: IntegrationSchema.unwrap().optional(),
    delivery: DeliverySchema.optional(),
    quality: QualitySchema.partial().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'nothing to update');
export type ProjectUpdate = z.infer<typeof ProjectUpdateSchema>;
export type ProjectCreate = z.infer<typeof ProjectCreateSchema>;

export const TaskCreateSchema = z.object({
  projectId: IdSchema,
  key: z
    .string()
    .regex(/^TASK-\d{3,6}$/)
    .optional()
    .describe('Human-readable key; generated when omitted'),
  kind: TaskKindSchema.default('feature'),
  title: z.string().min(1).max(200),
  objective: z.string().min(1),
  description: z.string().default(''),
  acceptanceCriteria: z.array(z.string().min(1)).min(1),
  allowedPaths: z.array(z.string().min(1)).min(1).describe('Glob patterns of files the task may modify'),
  requiredTests: z.array(z.string()).default([]),
  role: AgentRoleSchema.default('backend-engineer'),
  risk: RiskLevelSchema.optional().describe('Override; otherwise classified automatically'),
  implementerProvider: ProviderIdSchema.optional(),
  reviewerProvider: ProviderIdSchema.optional(),
  dependsOn: z.array(IdSchema).default([]),
  planning: PlanningModeSchema.default('auto'),
});
export type TaskCreate = z.infer<typeof TaskCreateSchema>;

export const TaskPlanningSchema = z.object({ planning: PlanningModeSchema });

/** Who checks one acceptance criterion: a person by hand, or the gates and the reviewer. */
export const TaskCriterionSchema = z.object({
  criterion: z.number().int().min(1).describe('number of the acceptance criterion, from 1'),
  person: z.boolean(),
});

/**
 * Several tasks created at once (e.g. an epic decomposition). `ref` names a task inside the graph;
 * `dependsOn` lists refs from the same graph or ids of existing tasks in the project.
 */
export const TaskGraphCreateSchema = z.object({
  tasks: z
    .array(
      TaskCreateSchema.omit({ projectId: true, dependsOn: true }).extend({
        ref: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
        dependsOn: z.array(z.string().min(1)).default([]),
      }),
    )
    .min(1)
    .max(200),
});
export type TaskGraphCreate = z.infer<typeof TaskGraphCreateSchema>;
