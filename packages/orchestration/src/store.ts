import type {
  AttemptEvidence,
  EvaluationRunRequest,
  EvaluationRunStatus,
  UnscoredTry,
  AcceptedFinding,
  CauseLabel,
  AgentExecutionResult,
  Budget,
  Integration,
  IntakeNotes,
  OwnerDecision,
  ImportedSkill,
  Sandbox,
  Scheduling,
  PlanningMode,
  AgentRole,
  ContextManifest,
  KnowledgeKind,
  KnowledgeStatus,
  ExecutionMode,
  FindingVerification,
  FactoryEvent,
  GateResult,
  ProviderId,
  ReviewResult,
  RiskLevel,
  SpecificationCheck,
  SpecificationEdit,
  SpecificationStage,
  SpecificationState,
  Delivery,
  Deployment,
  DeploymentState,
  Release,
  ReleaseState,
  PromptRef,
  PromptVersion,
  Scanners,
  Quality,
  OperationalPlan,
  Pattern,
  Promotion,
  Proposal,
  SourceMaterial,
  TaskKind,
  TaskState,
  TaskWorkflow,
  Waiting,
} from '@factory/contracts';
import { FactoryError } from '@factory/contracts';
import type { GeneratedFile, OutcomeFacts } from '@factory/domain';
import type { GateCommand } from '@factory/quality-gates';
import type { PullRequestCheck } from '@factory/workspace-manager';

/** Work on a release or a deployment. */
export interface SubjectJob {
  type: 'prepare_release' | 'deploy_release';
  subjectId: string;
  idempotencyKey: string;
}

/** A template as shipped with the code. */
export interface PromptSeed {
  id: string;
  description: string;
  variables: string[];
  content: string;
  checksum: string;
}
/** Template id to version. */
export type PromptPins = Record<string, number>;

export interface SettingRecord {
  key: string;
  value: unknown;
  /** Increments on every save; starts at 1. */
  version: number;
  updatedAt: string;
  updatedBy: string;
}

export interface ProjectRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  repositoryPath: string;
  defaultBranch: string;
  gates: GateCommand[];
  integration: Integration;
  scheduling: Scheduling;
  budget: Budget;
  sandbox: Sandbox;
  scanners: Scanners;
  quality: Quality;
  delivery: Delivery;
  /** Set when it was put away: hidden and closed for new work, with all its history. */
  archivedAt: string | null;
  createdAt: string;
}

/** What can be changed after a project exists. */
export type ProjectPatch = Partial<
  Pick<
    ProjectRecord,
    | 'scheduling'
    | 'budget'
    | 'sandbox'
    | 'scanners'
    | 'gates'
    | 'quality'
    | 'integration'
    | 'delivery'
    | 'archivedAt'
  >
>;

export interface TaskRecord {
  id: string;
  projectId: string;
  key: string;
  kind: TaskKind;
  title: string;
  objective: string;
  description: string;
  acceptanceCriteria: string[];
  allowedPaths: string[];
  requiredTests: string[];
  role: AgentRole;
  risk: RiskLevel;
  riskReasons: string[];
  implementerProvider: ProviderId | null;
  reviewerProvider: ProviderId | null;
  dependsOn: string[];
  planning: PlanningMode;
  state: TaskState;
  /** Incremented by each retry; workflow checkpoints are scoped to a run. */
  runNumber: number;
  /** Completed repair cycles in the current run. */
  reviewCycles: number;
  branch: string | null;
  baselineSha: string | null;
  worktreePath: string | null;
  /** Set in pull-request integration mode once the factory has opened a PR. */
  pullRequestUrl: string | null;
  pullRequestNumber: number | null;
  /** Checks of the open pull request, as last seen on the host. */
  checks: PullRequestCheck[];
  /** Files the factory itself wrote for this task (a pipeline, instructions): no agent implements it. */
  generated: GeneratedFile[] | null;
  /** The files they were made from, as git object ids (null: did not exist). Others make them outdated. */
  generatedFrom: Array<{ path: string; oid: string | null }> | null;
  /** The maintenance workflow that made this task, with its version. */
  workflow: TaskWorkflow | null;
  /** Documents and logs a person supplied: agents get them as untrusted context. */
  materials: SourceMaterial[];
  /** Traceability: the approved specification this task came from, and the requirements it implements. */
  specificationId: string | null;
  requirementIds: string[];
  /** The task's ref in the specification's plan, to find its contracts and story. */
  planRef: string | null;
  /** Required for critical risk before any agent starts. */
  operationalPlan: OperationalPlan | null;
  /** Weakened tests (see `weakenedTests`) the last gate run found open, and those a person accepted. */
  weakenedTests: string[];
  acceptedTests: string[];
  /** Set while a run waits for a provider's usage limit. */
  waiting: Waiting | null;
  createdAt: string;
  updatedAt: string;
}

/** One checkpointed stage of a specification run. */
export interface SpecificationStageRecord {
  executionId: string;
  provider: ProviderId;
  output: unknown;
  completedAt: string;
}

export interface SpecificationRecord {
  id: string;
  projectId: string;
  key: string;
  title: string;
  idea: string;
  state: SpecificationState;
  runNumber: number;
  authorProvider: ProviderId | null;
  criticProvider: ProviderId | null;
  designReview: 'auto' | 'always' | 'never';
  /** Documents and issues it started from, as they were then. */
  sources: SourceMaterial[];
  /** Assumptions, constraints and questions the requester gave. */
  intake: IntakeNotes | null;
  /** What people settled, numbered, across every run (read it with `decisionsOf`). */
  decisions: OwnerDecision[];
  stages: Partial<Record<SpecificationStage, SpecificationStageRecord>>;
  /**
   * A person's edited version of this run's output, if any. `revision` grows with every edit and every new
   * run, and is never reset: one number names exactly what someone has seen.
   */
  edit: SpecificationEdit | null;
  revision: number;
  /** The analyst's check of an edited revision. */
  check: SpecificationCheck | null;
  /** Set while a run waits for a provider's usage limit. */
  waiting: Waiting | null;
  outcome: Record<string, unknown>;
  createdTaskIds: string[];
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type ExecutionRecordStatus = 'running' | AgentExecutionResult['status'];

export interface ExecutionRecord {
  id: string;
  projectId: string;
  /** Exactly one of taskId and specificationId is set; none for an analysis. */
  taskId: string | null;
  specificationId: string | null;
  provider: ProviderId;
  providerVersion: string | null;
  mode: ExecutionMode;
  runNumber: number;
  cycle: number;
  correlationId: string;
  status: ExecutionRecordStatus;
  startedAt: string;
  finishedAt: string | null;
  result: AgentExecutionResult | null;
  eventsArtifact: string | null;
  /** Which knowledge and history the execution was given (null for older executions). */
  contextManifest?: ContextManifest | null;
  /** Which prompt versions it was given (null for executions from before they were recorded). */
  prompts?: PromptRef[] | null;
}

export interface KnowledgeRecord {
  id: string;
  projectId: string;
  kind: KnowledgeKind;
  title: string;
  body: string;
  appliesTo: string[];
  roles: AgentRole[];
  taskKinds: TaskKind[];
  tags: string[];
  status: KnowledgeStatus;
  expiresAt: string | null;
  reviewAt: string | null;
  source: 'human' | 'factory';
  provenance: Record<string, unknown>;
  /** The skill it was imported from. */
  skill: ImportedSkill | null;
  /** Grows with every change of what agents read. */
  version: number;
  /** Commit at which a person last wrote or confirmed it, to notice that the code moved on. */
  confirmedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** What of an entry is versioned: everything that decides what agents read. */
export const VERSIONED_KNOWLEDGE = [
  'kind',
  'title',
  'body',
  'appliesTo',
  'roles',
  'taskKinds',
  'tags',
  'skill',
] as const;
export type KnowledgeContent = Pick<KnowledgeRecord, (typeof VERSIONED_KNOWLEDGE)[number]>;
export interface KnowledgeVersionRecord {
  entryId: string;
  version: number;
  /** Null once the entry is deleted. */
  content: KnowledgeContent | null;
  /** SHA-256 of the body. */
  checksum: string;
  author: string;
  reason: string | null;
  createdAt: string;
}
export type NewKnowledge = Omit<
  KnowledgeRecord,
  'id' | 'createdAt' | 'updatedAt' | 'version' | 'expiresAt' | 'reviewAt' | 'skill' | 'confirmedAt'
> &
  Partial<Pick<KnowledgeRecord, 'expiresAt' | 'reviewAt' | 'skill' | 'confirmedAt'>>;

export type KnowledgePatch = Partial<
  Omit<
    KnowledgeRecord,
    'id' | 'projectId' | 'createdAt' | 'updatedAt' | 'source' | 'createdBy' | 'version' | 'status'
  >
> & { status?: Exclude<KnowledgeStatus, 'deleted'> };

/** PostgreSQL's jsonb does not keep the order of keys, so it must not matter. */
const ordered = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(ordered)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, x]) => [k, ordered(x)]),
        )
      : v;
export const sameContent = (a: KnowledgeContent, b: KnowledgeContent) =>
  JSON.stringify(ordered(knowledgeContent(a))) === JSON.stringify(ordered(knowledgeContent(b)));
export const editedRelease = (version: string) =>
  `release ${version} was edited after you read it: read it again`;

/** Refuse a change of a deleted entry, or of one that changed since it was read. */
export function assertChangeable(k: KnowledgeRecord, expected?: number) {
  if (k.status === 'deleted') throw new FactoryError('INVALID_TRANSITION', 'this entry was deleted');
  if (expected !== undefined && expected !== k.version)
    throw new FactoryError(
      'INVALID_TRANSITION',
      `this entry was changed meanwhile (version ${k.version}, you have ${expected}): reload it`,
    );
}

export const knowledgeContent = (k: KnowledgeContent): KnowledgeContent => ({
  kind: k.kind,
  title: k.title,
  body: k.body,
  appliesTo: k.appliesTo,
  roles: k.roles,
  taskKinds: k.taskKinds,
  tags: k.tags,
  skill: k.skill,
});

export interface StepRecord {
  taskId: string;
  runNumber: number;
  name: string;
  cycle: number;
  output: Record<string, unknown>;
  completedAt: string;
}

export interface GateRecord {
  id: string;
  taskId: string;
  runNumber: number;
  cycle: number;
  result: GateResult;
  createdAt: string;
}

export interface ReviewRecord {
  id: string;
  taskId: string;
  executionId: string;
  provider: ProviderId;
  runNumber: number;
  cycle: number;
  review: ReviewResult;
  /** Independent verification of the blocking findings, when it ran. */
  verification: FindingVerification[] | null;
  createdAt: string;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface ApprovalRecord {
  id: string;
  projectId: string;
  taskId: string;
  action: 'merge';
  status: ApprovalStatus;
  risk: RiskLevel;
  justification: string;
  /** The exact artifact this approval is bound to (branch head). */
  boundRef: string;
  boundSha: string;
  evidence: Record<string, unknown>;
  requiredRole: string;
  requestedBy: string;
  expiresAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export interface ApprovalEffects {
  transitions?: Array<{ taskId: string; from: TaskState; to: TaskState; audit: FactoryEvent }>;
  events?: FactoryEvent[];
}

export type JobType =
  | 'run_task'
  | 'merge_task'
  | 'run_specification'
  | 'check_specification'
  | 'prepare_release'
  | 'deploy_release'
  | 'run_evaluation';

/** Benchmarks give way to real work: whatever is queued for it is claimed first. */
export const EVALUATION_PRIORITY = -10;

export interface EvaluationRunRecord {
  id: string;
  dataset: string;
  version: string;
  checksum: string | null;
  /** The request as it was accepted, with the case list resolved. */
  request: EvaluationRunRequest;
  cases: string[];
  status: EvaluationRunStatus;
  stopReason: string | null;
  /** No request goes to a rate-limited provider before this. */
  pausedUntil: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface EvaluationResultRecord {
  id: string;
  runId: string;
  caseId: string;
  variant: string;
  repetition: number;
  /** The order attempts run in: variants take turns going first. */
  position: number;
  status: 'pending' | 'scored' | 'not_scored';
  tries: UnscoredTry[];
  /** What tries that were not scored used: it counts against the budget all the same. */
  spent: UsedBudget;
  evidence: AttemptEvidence | null;
}

export interface UsedBudget {
  usd: number;
  tokens: Partial<Record<ProviderId, number>>;
  executions: number;
  ms: number;
}

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'dead' | 'cancelled';

export interface JobRecord {
  id: string;
  type: JobType;
  /** Exactly one of these is set; `subjectId` is a release or a deployment. */
  taskId: string | null;
  specificationId: string | null;
  subjectId: string | null;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAfter: string;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  idempotencyKey: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export type NewTask = Omit<
  TaskRecord,
  | 'id'
  | 'state'
  | 'runNumber'
  | 'reviewCycles'
  | 'branch'
  | 'baselineSha'
  | 'worktreePath'
  | 'pullRequestUrl'
  | 'pullRequestNumber'
  | 'createdAt'
  | 'updatedAt'
  | 'specificationId'
  | 'requirementIds'
  | 'planRef'
  | 'checks'
  | 'generated'
  | 'generatedFrom'
  | 'workflow'
  | 'materials'
  | 'operationalPlan'
  | 'weakenedTests'
  | 'acceptedTests'
  | 'waiting'
> &
  Partial<
    Pick<
      TaskRecord,
      | 'specificationId'
      | 'requirementIds'
      | 'planRef'
      | 'generated'
      | 'generatedFrom'
      | 'workflow'
      | 'materials'
    >
  >;

export type NewSpecification = Pick<
  SpecificationRecord,
  'id' | 'projectId' | 'key' | 'title' | 'idea' | 'authorProvider' | 'criticProvider' | 'createdBy'
> &
  Partial<Pick<SpecificationRecord, 'designReview' | 'sources' | 'intake' | 'decisions'>>;

/**
 * Persistence port for the control plane. Implementations must make `transitionTask`
 * atomic (compare-and-set on the current state + audit event in one transaction).
 */
/** Exactly the version of a specification somebody looked at. */
export type SpecificationVersion = Pick<SpecificationRecord, 'id' | 'state' | 'runNumber' | 'revision'>;

export interface FactoryStore {
  /** The project and its audit event together, or neither. */
  createProject(
    p: Omit<ProjectRecord, 'createdAt' | 'archivedAt'>,
    audit: FactoryEvent,
  ): Promise<ProjectRecord>;
  getProject(id: string): Promise<ProjectRecord | null>;
  listProjects(): Promise<ProjectRecord[]>;
  updateProject(id: string, patch: ProjectPatch): Promise<ProjectRecord>;
  /** Reported provider usage summed over all executions of a project (unknown usage counts as 0). */
  projectUsage(projectId: string): Promise<{ costUsd: number; tokens: number; executions: number }>;

  createTask(t: NewTask, initialAudit: FactoryEvent): Promise<TaskRecord>;
  getTask(id: string): Promise<TaskRecord | null>;
  listTasks(filter?: { projectId?: string; state?: TaskState }): Promise<TaskRecord[]>;
  nextTaskKey(projectId: string): Promise<string>;
  /** Compare-and-set the task state and append the audit event atomically. Throws if `from` is stale. */
  transitionTask(
    id: string,
    from: TaskState,
    to: TaskState,
    audit: FactoryEvent,
    patch?: Partial<TaskRecord>,
  ): Promise<TaskRecord>;
  updateTask(
    id: string,
    patch: Partial<Omit<TaskRecord, 'id' | 'state'>>,
    /** Refuse when the task has another operational plan than this by now. */
    expected?: { operationalPlan: string },
  ): Promise<TaskRecord>;

  getStep(taskId: string, runNumber: number, name: string, cycle: number): Promise<StepRecord | null>;
  completeStep(step: Omit<StepRecord, 'completedAt'>): Promise<StepRecord>;

  createExecution(e: Omit<ExecutionRecord, 'finishedAt' | 'result' | 'status'>): Promise<ExecutionRecord>;
  finishExecution(id: string, result: AgentExecutionResult): Promise<ExecutionRecord>;
  getExecution(id: string): Promise<ExecutionRecord | null>;
  listExecutions(taskId: string): Promise<ExecutionRecord[]>;
  listSpecificationExecutions(specificationId: string): Promise<ExecutionRecord[]>;

  createSpecification(s: NewSpecification, audit: FactoryEvent): Promise<SpecificationRecord>;
  getSpecification(id: string): Promise<SpecificationRecord | null>;
  listSpecifications(filter?: {
    projectId?: string;
    state?: SpecificationState;
  }): Promise<SpecificationRecord[]>;
  nextSpecificationKey(projectId: string): Promise<string>;
  /**
   * Compare-and-set the state (and, with `guard`, the run number) and append the audit event
   * atomically. Throws INVALID_TRANSITION if either is stale: a finished run can never move a newer one.
   */
  transitionSpecification(
    id: string,
    from: SpecificationState,
    to: SpecificationState,
    audit: FactoryEvent,
    patch?: Partial<
      Pick<
        SpecificationRecord,
        | 'runNumber'
        | 'stages'
        | 'edit'
        | 'decisions'
        | 'revision'
        | 'check'
        | 'waiting'
        | 'outcome'
        | 'createdTaskIds'
        | 'decidedBy'
        | 'decidedAt'
        | 'decisionNote'
      >
    >,
    guard?: { runNumber: number; revision?: number },
  ): Promise<SpecificationRecord>;
  /**
   * Save a person's edit as revision `expected + 1`, only while the specification waits for review in
   * this run and nobody saved another edit since. The audit event is written with it.
   */
  saveSpecificationEdit(
    id: string,
    runNumber: number,
    expected: number,
    edit: SpecificationEdit,
    decisions: OwnerDecision[],
    audit: FactoryEvent,
  ): Promise<SpecificationRecord>;
  /** Record the analyst's check, only if the specification still waits for review at that revision. */
  saveSpecificationCheck(
    id: string,
    runNumber: number,
    check: SpecificationCheck,
  ): Promise<SpecificationRecord | null>;
  /**
   * Checkpoint one stage, only while the specification is DRAFTING in run `runNumber` (a cancelled
   * or restarted run cannot write into the new one). Returns null when that no longer holds.
   */
  saveSpecificationStage(
    id: string,
    runNumber: number,
    stage: SpecificationStage,
    record: SpecificationStageRecord,
  ): Promise<SpecificationRecord | null>;
  /** Null when it changed since. Every change of state and every edit ends a wait. */
  setSpecificationWaiting(
    seen: SpecificationVersion,
    waiting: Waiting | null,
  ): Promise<SpecificationRecord | null>;

  saveGateResults(
    taskId: string,
    runNumber: number,
    cycle: number,
    results: GateResult[],
  ): Promise<GateRecord[]>;
  listGateResults(taskId: string): Promise<GateRecord[]>;

  saveReview(r: Omit<ReviewRecord, 'id' | 'createdAt'>): Promise<ReviewRecord>;
  listReviews(taskId: string): Promise<ReviewRecord[]>;

  createApproval(
    a: Omit<ApprovalRecord, 'id' | 'createdAt' | 'status' | 'decidedBy' | 'decidedAt' | 'decisionNote'>,
  ): Promise<ApprovalRecord>;
  getApproval(id: string): Promise<ApprovalRecord | null>;
  listApprovals(filter?: { status?: ApprovalStatus; taskId?: string }): Promise<ApprovalRecord[]>;
  /**
   * Decide a pending approval. The decision, the task transitions (compare-and-set) and the audit
   * events commit together or not at all: no approved approval with a task left behind.
   */
  decideApproval(
    id: string,
    status: 'approved' | 'rejected' | 'expired',
    by: string,
    note: string | null,
    effects?: ApprovalEffects,
  ): Promise<ApprovalRecord>;

  /** Creates version 1. */
  createKnowledge(k: NewKnowledge): Promise<KnowledgeRecord>;
  getKnowledge(id: string): Promise<KnowledgeRecord | null>;
  listKnowledge(filter: {
    projectId: string;
    status?: KnowledgeStatus;
    kind?: KnowledgeKind;
  }): Promise<KnowledgeRecord[]>;
  /**
   * Change an entry. When that changes what agents read, a new version is kept with its author and
   * reason. With `expected`, an entry changed meanwhile is refused. A deleted entry cannot be changed.
   */
  updateKnowledge(
    id: string,
    patch: KnowledgePatch,
    by: { author: string; reason?: string | null; expected?: number },
  ): Promise<KnowledgeRecord>;
  listKnowledgeVersions(entryId: string): Promise<KnowledgeVersionRecord[]>;
  /** Remove the text of every version and mark the entry as deleted, with its audit event. */
  deleteKnowledge(id: string, audit: FactoryEvent): Promise<KnowledgeRecord>;

  /** A factory-wide setting (e.g. model settings), or null when it was never saved. */
  getSetting(key: string): Promise<SettingRecord | null>;
  /**
   * Save a setting and its audit event atomically. Compare-and-set on `expectedVersion` (0 when it was
   * never saved): an edit based on an older version fails with INVALID_TRANSITION instead of
   * overwriting someone else's change.
   */
  saveSetting(
    key: string,
    value: unknown,
    expectedVersion: number,
    actor: string,
    audit: FactoryEvent,
  ): Promise<SettingRecord>;

  /** One decision per finding: a new one for the same finding replaces it. */
  acceptFinding(a: AcceptedFinding, audit: FactoryEvent): Promise<void>;
  /** False when there is none with this id. */
  withdrawAcceptedFinding(projectId: string, id: string, audit: FactoryEvent): Promise<boolean>;
  listAcceptedFindings(projectId: string): Promise<AcceptedFinding[]>;

  appendAudit(e: FactoryEvent): Promise<void>;
  /** With `job`, the record and the job that works on it are written together or not at all. */
  createRelease(r: Release, audit: FactoryEvent, job?: SubjectJob): Promise<Release>;
  getRelease(id: string): Promise<Release | null>;
  /** Oldest first. */
  listReleases(projectId: string): Promise<Release[]>;
  /** Compare-and-set on the state, with the audit event written in the same transaction. */
  transitionRelease(
    id: string,
    from: ReleaseState,
    patch: Partial<Release>,
    audit: FactoryEvent,
    /** `updatedAt` of the version someone read: refuse when it was edited since. */
    seen?: string,
  ): Promise<Release>;
  createDeployment(d: Deployment, audit: FactoryEvent): Promise<Deployment>;
  getDeployment(id: string): Promise<Deployment | null>;
  listDeployments(projectId: string): Promise<Deployment[]>;
  /** Compare-and-set; at most one deployment per environment can be DEPLOYING. */
  transitionDeployment(
    id: string,
    from: DeploymentState,
    patch: Partial<Deployment>,
    audit: FactoryEvent,
    /** Written in the same transaction: a deployment is never DEPLOYING without a job for it. */
    job?: SubjectJob,
  ): Promise<Deployment>;

  /** Every stored prompt version, by template and version. */
  listPromptVersions(): Promise<PromptVersion[]>;
  /** Store the templates shipped with the code, following `seedAction`. Atomic and idempotent. */
  seedPrompts(templates: PromptSeed[]): Promise<void>;
  /** Make a stored version the active one; the version active until now becomes `retired`. */
  activatePromptVersion(template: string, version: number): Promise<void>;
  /** Fix the versions a run uses. First write wins: returns what is stored for the run. */
  pinPrompts(ownerId: string, runNumber: number, pins: PromptPins): Promise<PromptPins>;

  listAudit(filter: { taskId?: string; projectId?: string; limit?: number }): Promise<FactoryEvent[]>;

  /** Corrections and suggestions about causes, oldest first. They are only ever added. */
  addCauseLabels(labels: CauseLabel[], audit: FactoryEvent): Promise<void>;
  listCauseLabels(taskId: string): Promise<CauseLabel[]>;

  /** Recurring problems (#24). Saving replaces the record with the same id. */
  /** Adds new patterns; a known one gets the new evidence and keeps its status and when it was first seen. */
  savePatterns(patterns: Pattern[], audit: FactoryEvent): Promise<void>;
  dismissPattern(id: string, by: string, reason: string, audit: FactoryEvent): Promise<void>;
  listPatterns(filter?: { projectId?: string }): Promise<Pattern[]>;

  /** Proposed changes to templates (#25). */
  createProposal(proposal: Proposal, audit: FactoryEvent): Promise<void>;
  /** False when the proposal is no longer in `from`: someone else moved it. */
  updateProposal(
    id: string,
    from: Proposal['state'],
    patch: Partial<Proposal>,
    audit: FactoryEvent,
  ): Promise<boolean>;
  /** Newest first. */
  listProposals(): Promise<Proposal[]>;
  listPromotions(): Promise<Promotion[]>;
  /**
   * Makes a candidate text the active version of its template, with the record that lets a run load it.
   * With `claim`, the proposal moves to `promoted` in the same step; null, and nothing changes, when it
   * is no longer approved or the active version is no longer the text it was compared with.
   */
  promotePrompt(
    candidate: Omit<PromptVersion, 'version' | 'status' | 'createdAt'>,
    promotion: Omit<Promotion, 'version' | 'template' | 'checksum'>,
    audit: FactoryEvent,
    claim?: { proposalId: string; baseChecksum: string },
  ): Promise<Promotion | null>;

  /** What outcome metrics are computed from: small rows without texts, in one shape for every store. */
  outcomeFacts(filter?: { projectId?: string }): Promise<OutcomeFacts>;

  /** The run, its planned results and the audit event together, or none of them. */
  createEvaluationRun(
    run: EvaluationRunRecord,
    results: EvaluationResultRecord[],
    audit: FactoryEvent,
    /** The job that runs it, stored in the same transaction. */
    job: { type: 'run_evaluation'; subjectId: string; idempotencyKey: string; priority: number },
  ): Promise<EvaluationRunRecord>;
  getEvaluationRun(id: string): Promise<EvaluationRunRecord | null>;
  /** Newest first. */
  listEvaluationRuns(): Promise<EvaluationRunRecord[]>;
  /** Null, and nothing changes, when the run is not in one of the `from` states. */
  updateEvaluationRun(
    id: string,
    from: readonly EvaluationRunStatus[],
    patch: Partial<Pick<EvaluationRunRecord, 'status' | 'stopReason' | 'pausedUntil' | 'finishedAt'>>,
    audit?: FactoryEvent,
  ): Promise<EvaluationRunRecord | null>;
  /** In the order they run. */
  listEvaluationResults(runId: string): Promise<EvaluationResultRecord[]>;
  updateEvaluationResult(
    id: string,
    patch: Partial<Pick<EvaluationResultRecord, 'status' | 'tries' | 'spent' | 'evidence'>>,
  ): Promise<void>;
  /** Past successful executions of a provider in a mode, newest first: what estimates come from. */
  pastUsage(
    provider: ProviderId,
    mode: ExecutionMode,
    limit: number,
  ): Promise<Array<{ costUsd: number | null; tokens: number; ms: number }>>;

  /** Idempotent: returns the existing job when the key was already enqueued. */
  enqueueJob(
    j: { type: JobType; idempotencyKey: string; maxAttempts?: number; priority?: number } & (
      | { taskId: string; specificationId?: undefined; subjectId?: undefined }
      | { specificationId: string; taskId?: undefined; subjectId?: undefined }
      | { subjectId: string; taskId?: undefined; specificationId?: undefined }
    ),
  ): Promise<JobRecord>;
  /** Claim one due job (queued, or running with an expired lease). */
  claimJob(owner: string, leaseMs: number): Promise<JobRecord | null>;
  heartbeatJob(id: string, owner: string, leaseMs: number): Promise<boolean>;
  completeJob(id: string, owner: string, status: 'succeeded' | 'cancelled'): Promise<void>;
  failJob(id: string, owner: string, error: string, retryInMs: number | null): Promise<JobRecord>;
  /** Put a claimed job back in the queue after `delayMs` without counting the attempt (deferral). */
  releaseJob(id: string, owner: string, delayMs: number, note: string): Promise<JobRecord>;
  /** Make the queued jobs of a task or a specification due now. */
  hurryJobs(subject: { taskId: string } | { specificationId: string }): Promise<void>;
  getJob(id: string): Promise<JobRecord | null>;
}

/** The next SPEC-n key (never a reused one). */
export function nextSpecKeyAfter(keys: readonly string[]): string {
  const max = Math.max(0, ...keys.map((k) => Number(/^SPEC-(\d+)$/.exec(k)?.[1] ?? 0)));
  return `SPEC-${String(max + 1).padStart(3, '0')}`;
}

/** The next TASK-n key: one above the highest existing number (explicit keys included), never a reused one. */
export function nextKeyAfter(keys: readonly string[]): string {
  const max = Math.max(0, ...keys.map((k) => Number(/^TASK-(\d+)$/.exec(k)?.[1] ?? 0)));
  return `TASK-${String(max + 1).padStart(3, '0')}`;
}

/** Why a decision or edit based on an older revision is refused. */
export const editedSince = (key: string, current: number, expected: number) =>
  `${key} changed since you opened it (now revision ${current}, yours is ${expected}): reload it first`;
