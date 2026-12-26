// View models for the dashboard: a thin, browser-only mirror of the API's JSON (no server imports).

export type TaskState =
  | 'DRAFT'
  | 'SPECIFIED'
  | 'PLANNED'
  | 'READY'
  | 'ASSIGNED'
  | 'EXECUTING'
  | 'VALIDATING'
  | 'REVIEWING'
  | 'REWORK_REQUIRED'
  | 'APPROVAL_PENDING'
  | 'APPROVED'
  | 'MERGING'
  | 'MERGED'
  | 'COMPLETED'
  | 'BLOCKED'
  | 'FAILED'
  | 'CANCELLED'
  | 'PAUSED'
  | 'TIMED_OUT'
  | 'BUDGET_EXHAUSTED'
  | 'POLICY_VIOLATION'
  | 'MERGE_CONFLICT';

export interface ScannerSetting {
  mode: 'off' | 'warn' | 'block';
  minSeverity: 'low' | 'medium' | 'high' | 'critical';
}
export interface InfrastructureSetting extends ScannerSetting {
  buildImages?: boolean;
}
/** A scanner finding that stops a task or a release. */
export interface GateFinding {
  fingerprint: string;
  id: string;
  subject: string;
  severity: ScannerSetting['minSeverity'];
  detail: string;
}
export interface AcceptedFinding extends GateFinding {
  accepted: { id: string; reason: string; until: string; by: string };
}

export type TestType =
  | 'unit'
  | 'integration'
  | 'end-to-end'
  | 'contract'
  | 'migration'
  | 'security'
  | 'performance'
  | 'accessibility'
  | 'smoke';
export interface GateCommand {
  gate: 'C' | 'D' | 'E';
  name: string;
  argv: string[];
  timeoutMs: number;
  type?: TestType;
}
export interface TestMatrixEntry {
  type: TestType;
  reason: string;
  required: boolean;
}
export interface TestProposal {
  languages: string[];
  frameworks: string[];
  matrix: TestMatrixEntry[];
}
export type ArchitectureRule = { id: string; reason: string } & (
  | { kind: 'forbid' | 'only'; from: string[]; to: string[] }
  | { kind: 'entry'; area: string; entry: string[] }
  | { kind: 'no-cycles'; within: string[] }
);

export interface Project {
  id: string;
  slug: string;
  name: string;
  repositoryPath: string;
  defaultBranch: string;
  integration: {
    mode: 'local-merge' | 'pull-request';
    remote: string;
    draft: boolean;
    requiredChecks: string[];
  };
  /** What tests the result of a merge. */
  mergedResults: { tested: boolean; detail: string };
  delivery: {
    build: string[];
    artifacts: string[];
    environments: Array<{
      name: string;
      kind: 'compose';
      composeFile: string;
      healthUrl: string;
      healthTimeoutMs: number;
      dockerContext: string;
      envFile: string;
    }>;
  };
  archivedAt: string | null;
  scheduling: { autoRun: boolean };
  budget: { usd?: number; tokens?: number };
  sandbox: {
    mode: 'container' | 'host';
    image: string;
    setup?: string[];
    memoryMb: number;
    cpus: number;
    pidsLimit: number;
    services?: GateService[];
  };
  scanners: {
    dependencies: ScannerSetting;
    staticAnalysis: ScannerSetting;
    infrastructure: InfrastructureSetting;
  };
  gates: GateCommand[];
  quality: {
    architecture: { mode: 'off' | 'warn' | 'block'; rules: ArchitectureRule[] };
    tests: { matrix: TestMatrixEntry[]; weakened: 'off' | 'warn' | 'block' };
    risk: { mode: 'advise' | 'enforce'; extra: Record<string, unknown> };
  };
}

/** Work that waits for a provider's usage limit and continues by itself. */
export interface Waiting {
  provider: string;
  until: string;
  reason: string;
}

export type PlanningMode = 'auto' | 'none' | 'single' | 'dual';
export const PLANNING_MODES: Array<[PlanningMode, string]> = [
  ['auto', 'Auto'],
  ['none', 'None'],
  ['single', 'Single'],
  ['dual', 'Dual'],
];

export interface Task {
  id: string;
  projectId: string;
  key: string;
  kind: string;
  /** The maintenance workflow that made it, if any. */
  workflow: { id: string; version: number } | null;
  title: string;
  objective: string;
  acceptanceCriteria: string[];
  allowedPaths: string[];
  risk: 'low' | 'medium' | 'high' | 'critical';
  riskReasons: string[];
  implementerProvider: string | null;
  reviewerProvider: string | null;
  operationalPlan: {
    id: string;
    steps: string;
    rollback: string;
    verification: string;
    attachedBy: string;
    approvedBy: string | null;
    approvedAt: string | null;
  } | null;
  /** Checks of the open pull request, as last seen on the host. */
  checks: Array<{ name: string; state: 'pending' | 'success' | 'failure'; url: string | null }>;
  /** Tests the last change weakened and nobody accepted yet, as `kind:file:name`. */
  weakenedTests: string[];
  dependsOn: string[];
  planning: PlanningMode;
  waiting: Waiting | null;
  state: TaskState;
  runNumber: number;
  reviewCycles: number;
  branch: string | null;
  baselineSha: string | null;
  pullRequestUrl: string | null;
  updatedAt: string;
}

export interface Usage {
  source: 'reported' | 'estimated' | 'unknown';
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  costUsd?: number;
  durationMs?: number;
  model?: string;
}

export interface PromptSummary {
  template: string;
  version: number;
  description: string;
  variables: string[];
  checksum: string;
  author: string;
  status: 'candidate' | 'active' | 'retired';
  createdAt: string;
}

export interface Execution {
  id: string;
  provider: string;
  providerVersion: string | null;
  mode: 'implement' | 'review' | 'plan';
  runNumber: number;
  cycle: number;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  /** Absent on executions from before prompt versions were recorded. */
  prompts?: Array<{ template: string; version: number | null; checksum: string }> | null;
  result: { summary: string; usage: Usage; error?: { code: string; message: string } } | null;
}

export interface Finding {
  id: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  category: string;
  file?: string;
  lineStart?: number;
  description: string;
  evidence?: string;
  recommendation?: string;
  earlier?: { relation: 'repeats' | 'contradicts'; ref: string } | null;
  /** New on code that did not change since the last review: shown, but it does not block. */
  late?: true;
}

/** A database or another service that runs next to the gates. */
export interface GateService {
  name: string;
  image: string;
  user?: string | undefined;
  env: Record<string, string>;
  command?: string[];
  ready: string[];
  readyTimeoutSeconds: number;
  memoryMb: number;
  gateEnv: Record<string, string>;
}

export interface Approval {
  id: string;
  projectId: string;
  taskId: string;
  action: 'merge';
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  risk: Task['risk'];
  justification: string;
  boundRef: string;
  boundSha: string;
  evidence: {
    reviewId?: string;
    /** Absent on approvals requested before the factory recorded it. */
    review?: { open: Array<{ severity: string; count: number }>; refuted: number; summary: string };
    /** `summary` explains a warning; absent on older approvals. */
    gates?: Array<{ gate: string; status: string; summary?: string }>;
    riskReasons?: string[];
    /** Acceptance criteria nobody has checked yet: the approver does. */
    openCriteria?: string[];
  };
  requiredRole: string;
  expiresAt: string;
  decidedBy: string | null;
  createdAt: string;
}

export interface FactoryEvent {
  id: string;
  type: string;
  at: string;
  projectId: string;
  taskId: string | null;
  /** The specification an event belongs to (specification events). */
  workflowId?: string | null;
  executionId: string | null;
  actor: string;
  payload: Record<string, unknown>;
}

export interface TaskDetail {
  task: Task;
  executions: Execution[];
  gates: Array<{
    id: string;
    runNumber: number;
    cycle: number;
    result: { gate: string; status: string; summary: string; findings?: GateFinding[] };
  }>;
  reviews: Array<{
    id: string;
    provider: string;
    cycle: number;
    review: { verdict: string; findings: Finding[]; remainingRisks: string[] };
    verification: Array<{
      findingId: string;
      verdict: 'confirmed' | 'refuted' | 'inconclusive';
      evidence: string;
      provider: string;
    }> | null;
  }>;
  approvals: Approval[];
  audit: FactoryEvent[];
  /** Checks that failed on the code host, by run. The log is output of the project: text, never trusted. */
  pipelineFailures: Array<{ runNumber: number; checks: string; pullRequest: string; log: string }>;
  running: boolean;
}

export interface TaskDiff {
  branch: string | null;
  baseSha: string | null;
  headSha: string | null;
  patch: string;
  files: Array<{ path: string; added: number; removed: number }>;
}

export type KnowledgeKind = 'convention' | 'decision' | 'skill' | 'lesson';

export interface KnowledgeEntry {
  id: string;
  projectId: string;
  kind: KnowledgeKind;
  title: string;
  body: string;
  appliesTo: string[];
  roles: string[];
  taskKinds: string[];
  tags: string[];
  status: 'active' | 'proposed' | 'archived' | 'deleted';
  expiresAt: string | null;
  reviewAt: string | null;
  version: number;
  skill: { manifest: { id: string; version: number }; origin: SkillOrigin } | null;
  source: 'human' | 'factory';
  provenance: { taskKey?: string; findingId?: string };
  createdBy: string;
  createdAt: string;
}

export type SkillOrigin = 'factory' | 'project';
export interface KnowledgeVersion {
  version: number;
  content: { title: string; body: string } | null;
  author: string;
  reason: string | null;
  createdAt: string;
}
export interface SkillList {
  invalid: Array<{ id: string; origin: SkillOrigin; reason: string }>;
  skills: Array<{
    id: string;
    name: string;
    description: string;
    version: number;
    origin: SkillOrigin;
    checksum: string;
    text: string;
    used: {
      knowledgeId: string;
      version: number;
      status: KnowledgeEntry['status'];
      origin: SkillOrigin;
    } | null;
    update: boolean;
  }>;
}
export interface InstructionFiles {
  upToDate: boolean;
  files: Array<{ path: string; state: 'current' | 'missing' | 'outdated' | 'unmanaged'; content: string }>;
}
export interface OutdatedPackages {
  packages: Array<{
    name: string;
    current: string;
    latest: string;
    kind: 'patch' | 'minor' | 'major';
    group: string;
  }>;
  notes: string[];
}
export interface ScanReport {
  findings: Array<{
    scan: 'dependencies' | 'staticAnalysis' | 'infrastructure';
    id: string;
    subject: string;
    severity: 'low' | 'medium' | 'high' | 'critical';
    detail: string;
    count: number;
  }>;
  problems: Array<{ scan: string; reason: string }>;
  notes: string[];
}
export interface RepositoryReport {
  path: string;
  branch: string;
  commit: string;
  files: number;
  languages: Array<{ name: string; files: number }>;
  frameworks: string[];
  tests: { files: number };
  improvements: Array<{ priority: 'high' | 'medium' | 'low'; title: string; why: string }>;
  project: {
    name: string;
    repositoryPath: string;
    defaultBranch: string;
    gates: GateCommand[];
    sandbox: { image?: string; setup?: string[] };
  };
}

export interface ContextPreview {
  items: Array<{ kind: string; title: string; content: string; trusted: boolean }>;
  manifest: Array<{
    source: 'knowledge' | 'history' | 'specification' | 'code' | 'document' | 'operational-plan';
    id: string;
    title: string;
    kind: string;
    reason: string;
    chars: number;
  }>;
}

export type SpecificationState =
  'DRAFTING' | 'REVIEW_PENDING' | 'APPROVED' | 'REJECTED' | 'FAILED' | 'CANCELLED';

export type SpecificationStage =
  | 'product'
  | 'analysis'
  | 'revision'
  | 're-analysis'
  | 'architecture'
  | 'architecture-repair'
  | 'design-review'
  | 'design-revision';

export interface Specification {
  id: string;
  projectId: string;
  key: string;
  title: string;
  idea: string;
  state: SpecificationState;
  waiting: Waiting | null;
  runNumber: number;
  stages: Partial<Record<SpecificationStage, { executionId: string; provider: string; completedAt: string }>>;
  outcome: {
    reason?: string;
    feedback?: string;
    issues?: PlanIssue[];
    unresolvedBlockingFindings?: string[];
    designReviewSkipped?: string;
    designRevisionUsed?: boolean;
    /** Plan ref → created task id, once approved. */
    taskRefs?: Record<string, string>;
  };
  /** Grows with every edit and every new run: names exactly the version being looked at. */
  revision: number;
  edit: { editedBy: string; editedAt: string } | null;
  check: {
    revision: number;
    status: 'queued' | 'done' | 'failed';
    provider?: string;
    executionId?: string;
    reason?: string;
  } | null;
  createdTaskIds: string[];
  decidedBy: string | null;
  decisionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Requirement {
  id: string;
  kind: 'functional' | 'non-functional';
  statement: string;
  priority: 'must' | 'should' | 'could';
  acceptanceCriteria: string[];
  rationale: string;
}

export interface PlanIssue {
  code: string;
  message: string;
}

export interface ReadinessCheck {
  check: string;
  status: 'ok' | 'failed' | 'missing' | 'note';
  required: boolean;
  detail: string;
}
export interface Release {
  id: string;
  version: string;
  previousVersion: string | null;
  state: 'PREPARING' | 'REVIEW_PENDING' | 'PUBLISHING' | 'RELEASED' | 'REJECTED' | 'FAILED';
  sha: string;
  changelog: string;
  rollback: string;
  artifacts: Array<{ name: string; sha256: string; bytes: number }>;
  evidence: { versionReason: string; gates: Array<{ blocking: boolean; findings?: GateFinding[] }> } | null;
  readiness: ReadinessCheck[];
  reason: string | null;
  decidedBy: string | null;
  createdAt: string;
  /** Names the version that was read, when it is approved. */
  updatedAt: string;
}
export interface Deployment {
  id: string;
  releaseId: string;
  environment: string;
  state: 'APPROVAL_PENDING' | 'DEPLOYING' | 'HEALTHY' | 'ROLLED_BACK' | 'FAILED' | 'REJECTED';
  readiness: ReadinessCheck[];
  previousReleaseId: string | null;
  log: string;
  reason: string | null;
  requestedBy: string;
  decidedBy: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

export interface DesignDocument {
  markdown: string;
  diagrams: { context: string; containers: string; entities: string | null };
  openapi: object | null;
}

export interface SpecificationTrace {
  markdown: string;
  requirements: Array<{
    id: string;
    statement: string;
    status: 'done' | 'partly' | 'open' | 'missing';
    tasks: string[];
    gaps: string[];
  }>;
  tasks: Array<{
    id: string;
    key: string;
    title: string;
    commit: string | null;
    tests: Array<{ name: string }>;
    review: { provider: string; verdict: string } | null;
    approvedBy: string | null;
  }>;
}

export interface SpecificationChange {
  area: 'product' | 'requirement' | 'design' | 'decision' | 'task' | 'story' | 'answer';
  id: string;
  field: string | null;
  from: unknown;
  to: unknown;
}

export interface SpecificationDetail {
  specification: Specification;
  product: {
    title: string;
    problem: string;
    vision: string;
    targetUsers: string[];
    requirements: Requirement[];
    successMetrics: string[];
    assumptions: string[];
    outOfScope: string[];
    openQuestions: string[];
  } | null;
  analysis: {
    verdict: 'sound' | 'needs_revision';
    summary: string;
    findings: Array<{
      id: string;
      kind: string;
      severity: 'blocking' | 'major' | 'minor';
      requirementIds: string[];
      description: string;
      suggestion: string;
    }>;
    edgeCases: string[];
  } | null;
  design: {
    summary: string;
    components: Array<{ name: string; responsibility: string; kind: string }>;
    api: Array<{ method: string; path: string; summary: string; access: string; requirementIds: string[] }>;
    dataModel: Array<{ name: string; requirementIds: string[] }>;
    accessControl: string;
    threats: Array<{ id: string; threat: string; target: string; mitigation: string; severity: string }>;
    testing: string;
    deployment: string;
    notApplicable: Array<{ section: string; reason: string }>;
    architectureRules: ArchitectureRule[];
    epics: Array<{ id: string; title: string; goal: string }>;
    stories: Array<{ id: string; epicId: string; title: string; story: string; requirementIds: string[] }>;
    decisions: Array<{
      id: string;
      title: string;
      context: string;
      decision: string;
      consequences: string;
      alternatives: string[];
    }>;
    risks: string[];
    tasks: Array<{
      ref: string;
      title: string;
      kind: string;
      role: string;
      objective: string;
      acceptanceCriteria: string[];
      allowedPaths: string[];
      dependsOn: string[];
      requirementIds: string[];
      storyId: string;
      complexity: { size: string; reason: string; uncertainty: string } | null;
      requiredTests: string[];
      endpoints: string[];
      entities: string[];
    }>;
  } | null;
  designReview: {
    verdict: 'sound' | 'needs_revision';
    summary: string;
    findings: Array<{
      id: string;
      severity: string;
      area: string;
      refs: string[];
      description: string;
      suggestion: string;
    }>;
  } | null;
  answers: Array<{ question: string; answer: string }>;
  /** What people settled, across every run, and whether the requirements carry it. */
  decisions: Array<{
    id: string;
    kind: 'constraint' | 'answer' | 'note';
    text: string;
    question?: string;
    by: string;
    at: string;
    run: number;
    status: 'covered' | 'uncovered' | 'unchecked';
    requirementIds: string[];
    analystNote: string;
  }>;
  /** What people changed in the agents' version. */
  changes: SpecificationChange[];
  issues: PlanIssue[];
  executions: Array<Execution & { mode: string }>;
  tasks: Task[];
}

export type ConfigurableProvider = 'claude-code' | 'codex';
export interface ModelChoice {
  model?: string;
  effort?: string;
}
export interface ProviderModelSettings extends ModelChoice {
  modes?: Partial<Record<string, ModelChoice>>;
}
export type ModelSettings = Partial<Record<ConfigurableProvider, ProviderModelSettings>>;
export interface ModelSettingsView {
  saved: ModelSettings;
  environment: ModelSettings;
  effective: ModelSettings;
  effortLevels: Record<ConfigurableProvider, string[]>;
  modes: string[];
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
}
