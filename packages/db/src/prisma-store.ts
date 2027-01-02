import { createHash, randomUUID } from 'node:crypto';
import { Prisma, PrismaClient, type Task as TaskRow } from '@prisma/client';
import {
  BudgetSchema,
  FactoryError,
  IntegrationSchema,
  SandboxSchema,
  DeliverySchema,
  QualitySchema,
  StoredScannersSchema,
  SchedulingSchema,
  type AcceptedFinding,
  type CauseLabel,
  type Pattern,
  type Promotion,
  type Proposal,
  type ExecutionMode,
  type ProviderId,
  type AgentExecutionResult,
  type Deployment,
  type DeploymentState,
  type FactoryEvent,
  type Release,
  type ReleaseState,
  type GateFinding,
  type GateResult,
  type PromptVersion,
  type SpecificationCheck,
  type OwnerDecision,
  type SpecificationEdit,
  type SpecificationStage,
  type SpecificationState,
  type TaskState,
  type Waiting,
} from '@factory/contracts';
import {
  OUTCOME_EVENTS,
  inputTokensOf,
  REPOSITORY_AUTHOR,
  reviewFact,
  seedAction,
  type EventFact,
  type ExecutionFact,
  type OutcomeFacts,
  type TaskFact,
} from '@factory/domain';
import {
  assertChangeable,
  editedRelease,
  editedSince,
  knowledgeContent,
  nextKeyAfter,
  nextSpecKeyAfter,
  sameContent,
} from '@factory/orchestration';
import type {
  ApprovalEffects,
  ApprovalRecord,
  ExecutionRecord,
  FactoryStore,
  GateRecord,
  JobRecord,
  KnowledgePatch,
  KnowledgeRecord,
  KnowledgeVersionRecord,
  NewKnowledge,
  JobType,
  EvaluationResultRecord,
  EvaluationRunRecord,
  NewSpecification,
  NewTask,
  ProjectPatch,
  ProjectRecord,
  PromptPins,
  PromptSeed,
  ReviewRecord,
  SettingRecord,
  SpecificationRecord,
  SpecificationVersion,
  SpecificationStageRecord,
  StepRecord,
  SubjectJob,
  TaskRecord,
} from '@factory/orchestration';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const json = (v: unknown) => v as Prisma.InputJsonValue;

function toEvaluationRun(r: Prisma.EvaluationRunGetPayload<object>): EvaluationRunRecord {
  return {
    ...r,
    request: r.request as unknown as EvaluationRunRecord['request'],
    cases: r.cases as string[],
    status: r.status as EvaluationRunRecord['status'],
    pausedUntil: iso(r.pausedUntil),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    finishedAt: iso(r.finishedAt),
  };
}

function toTask(r: TaskRow & { dependsOn?: { dependsOnId: string }[] }): TaskRecord {
  return {
    id: r.id,
    projectId: r.projectId,
    key: r.key,
    kind: r.kind as TaskRecord['kind'],
    title: r.title,
    objective: r.objective,
    description: r.description,
    acceptanceCriteria: r.acceptanceCriteria as string[],
    allowedPaths: r.allowedPaths as string[],
    requiredTests: r.requiredTests as string[],
    role: r.role as TaskRecord['role'],
    risk: r.risk as TaskRecord['risk'],
    riskReasons: r.riskReasons as string[],
    implementerProvider: r.implementerProvider as TaskRecord['implementerProvider'],
    reviewerProvider: r.reviewerProvider as TaskRecord['reviewerProvider'],
    dependsOn: (r.dependsOn ?? []).map((d) => d.dependsOnId),
    planning: r.planning as TaskRecord['planning'],
    state: r.state as TaskState,
    runNumber: r.runNumber,
    reviewCycles: r.reviewCycles,
    branch: r.branch,
    baselineSha: r.baselineSha,
    worktreePath: r.worktreePath,
    pullRequestUrl: r.pullRequestUrl,
    pullRequestNumber: r.pullRequestNumber,
    specificationId: r.specificationId,
    requirementIds: r.requirementIds as string[],
    planRef: r.planRef,
    workflow: (r.workflow as TaskRecord['workflow']) ?? null,
    materials: r.materials as unknown as TaskRecord['materials'],
    checks: r.checks as unknown as TaskRecord['checks'],
    generated: (r.generated as unknown as TaskRecord['generated']) ?? null,
    generatedFrom: (r.generatedFrom as unknown as TaskRecord['generatedFrom']) ?? null,
    operationalPlan: (r.operationalPlan as TaskRecord['operationalPlan']) ?? null,
    weakenedTests: r.weakenedTests as string[],
    acceptedTests: r.acceptedTests as string[],
    waiting: (r.waiting as unknown as TaskRecord['waiting']) ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

type SpecRow = Prisma.SpecificationGetPayload<object>;
const toSpecification = (r: SpecRow): SpecificationRecord => ({
  id: r.id,
  projectId: r.projectId,
  key: r.key,
  title: r.title,
  idea: r.idea,
  state: r.state as SpecificationState,
  runNumber: r.runNumber,
  authorProvider: r.authorProvider as SpecificationRecord['authorProvider'],
  criticProvider: r.criticProvider as SpecificationRecord['criticProvider'],
  designReview: r.designReview as SpecificationRecord['designReview'],
  sources: r.sources as unknown as SpecificationRecord['sources'],
  intake: (r.intake as SpecificationRecord['intake']) ?? null,
  decisions: r.decisions as unknown as SpecificationRecord['decisions'],
  stages: r.stages as SpecificationRecord['stages'],
  edit: (r.edit as SpecificationRecord['edit']) ?? null,
  revision: r.revision,
  check: (r.editCheck as SpecificationRecord['check']) ?? null,
  waiting: (r.waiting as unknown as SpecificationRecord['waiting']) ?? null,
  outcome: r.outcome as Record<string, unknown>,
  createdTaskIds: r.createdTaskIds as string[],
  decidedBy: r.decidedBy,
  decidedAt: iso(r.decidedAt),
  decisionNote: r.decisionNote,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

const TASK_INCLUDE = { dependsOn: { select: { dependsOnId: true } } } as const;

function taskPatch(patch: Partial<TaskRecord>): Prisma.TaskUpdateInput {
  const out: Prisma.TaskUpdateInput = {};
  if (patch.implementerProvider !== undefined) out.implementerProvider = patch.implementerProvider;
  if (patch.reviewerProvider !== undefined) out.reviewerProvider = patch.reviewerProvider;
  if (patch.runNumber !== undefined) out.runNumber = patch.runNumber;
  if (patch.reviewCycles !== undefined) out.reviewCycles = patch.reviewCycles;
  if (patch.branch !== undefined) out.branch = patch.branch;
  if (patch.baselineSha !== undefined) out.baselineSha = patch.baselineSha;
  if (patch.worktreePath !== undefined) out.worktreePath = patch.worktreePath;
  if (patch.pullRequestUrl !== undefined) out.pullRequestUrl = patch.pullRequestUrl;
  if (patch.pullRequestNumber !== undefined) out.pullRequestNumber = patch.pullRequestNumber;
  if (patch.risk !== undefined) out.risk = patch.risk;
  if (patch.riskReasons !== undefined) out.riskReasons = json(patch.riskReasons);
  if (patch.operationalPlan !== undefined)
    out.operationalPlan = patch.operationalPlan ? json(patch.operationalPlan) : Prisma.DbNull;
  if (patch.checks !== undefined) out.checks = json(patch.checks);
  if (patch.weakenedTests !== undefined) out.weakenedTests = json(patch.weakenedTests);
  if (patch.acceptedTests !== undefined) out.acceptedTests = json(patch.acceptedTests);
  if (patch.waiting !== undefined) out.waiting = patch.waiting ? json(patch.waiting) : Prisma.DbNull;
  if (patch.planning !== undefined) out.planning = patch.planning;
  return out;
}

function auditData(e: FactoryEvent): Prisma.AuditEventCreateInput {
  return {
    id: e.id,
    type: e.type,
    at: new Date(e.at),
    projectId: e.projectId,
    workflowId: e.workflowId,
    taskId: e.taskId,
    executionId: e.executionId,
    correlationId: e.correlationId,
    actor: e.actor,
    payloadVersion: e.payloadVersion,
    payload: json(e.payload),
  };
}

type SettingRow = Prisma.FactorySettingGetPayload<object>;
const toSetting = (r: SettingRow): SettingRecord => ({
  key: r.key,
  value: r.value,
  version: r.version,
  updatedAt: r.updatedAt.toISOString(),
  updatedBy: r.updatedBy,
});

type ExecRow = Prisma.AgentExecutionGetPayload<object>;
const toExecution = (r: ExecRow): ExecutionRecord => ({
  id: r.id,
  projectId: r.projectId,
  taskId: r.taskId,
  specificationId: r.specificationId,
  provider: r.provider as ExecutionRecord['provider'],
  providerVersion: r.providerVersion,
  mode: r.mode as ExecutionRecord['mode'],
  runNumber: r.runNumber,
  cycle: r.cycle,
  correlationId: r.correlationId,
  status: r.status as ExecutionRecord['status'],
  startedAt: r.startedAt.toISOString(),
  finishedAt: iso(r.finishedAt),
  result: (r.result as AgentExecutionResult | null) ?? null,
  eventsArtifact: r.eventsArtifact,
  contextManifest: (r.contextManifest as ExecutionRecord['contextManifest']) ?? null,
  prompts: (r.prompts as ExecutionRecord['prompts']) ?? null,
});

type KnowledgeRow = Prisma.KnowledgeEntryGetPayload<object>;
const toKnowledge = (r: KnowledgeRow): KnowledgeRecord => ({
  id: r.id,
  projectId: r.projectId,
  kind: r.kind as KnowledgeRecord['kind'],
  title: r.title,
  body: r.body,
  appliesTo: r.appliesTo as string[],
  roles: r.roles as KnowledgeRecord['roles'],
  taskKinds: r.taskKinds as KnowledgeRecord['taskKinds'],
  tags: r.tags as string[],
  status: r.status as KnowledgeRecord['status'],
  expiresAt: iso(r.expiresAt),
  reviewAt: iso(r.reviewAt),
  source: r.source as KnowledgeRecord['source'],
  provenance: r.provenance as Record<string, unknown>,
  skill: (r.skill as unknown as KnowledgeRecord['skill']) ?? null,
  version: r.version,
  confirmedAt: r.confirmedAt,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

async function lockKnowledge(tx: Prisma.TransactionClient, id: string): Promise<KnowledgeRow> {
  await tx.$queryRaw`SELECT 1 FROM "KnowledgeEntry" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const row = await tx.knowledgeEntry.findUnique({ where: { id } });
  if (!row) throw new FactoryError('NOT_FOUND', `knowledge ${id}`);
  return row;
}
async function keepVersion(
  tx: Prisma.TransactionClient,
  k: KnowledgeRecord,
  author: string,
  reason: string | null,
) {
  await tx.knowledgeVersion.create({
    data: {
      entryId: k.id,
      version: k.version,
      content: json(knowledgeContent(k)),
      checksum: createHash('sha256').update(k.body).digest('hex'),
      author,
      reason,
    },
  });
}

type ApprovalRow = Prisma.ApprovalGetPayload<object>;
const toApproval = (r: ApprovalRow): ApprovalRecord => ({
  id: r.id,
  projectId: r.projectId,
  taskId: r.taskId,
  action: r.action as 'merge',
  status: r.status,
  risk: r.risk as ApprovalRecord['risk'],
  justification: r.justification,
  boundRef: r.boundRef,
  boundSha: r.boundSha,
  evidence: r.evidence as Record<string, unknown>,
  requiredRole: r.requiredRole,
  requestedBy: r.requestedBy,
  expiresAt: r.expiresAt.toISOString(),
  decidedBy: r.decidedBy,
  decidedAt: iso(r.decidedAt),
  decisionNote: r.decisionNote,
  createdAt: r.createdAt.toISOString(),
});

type JobRow = Prisma.JobGetPayload<object>;
const toJob = (r: JobRow): JobRecord => ({
  id: r.id,
  type: r.type as JobType,
  taskId: r.taskId,
  specificationId: r.specificationId,
  subjectId: r.subjectId,
  status: r.status,
  attempts: r.attempts,
  maxAttempts: r.maxAttempts,
  runAfter: r.runAfter.toISOString(),
  leaseOwner: r.leaseOwner,
  leaseExpiresAt: iso(r.leaseExpiresAt),
  idempotencyKey: r.idempotencyKey,
  lastError: r.lastError,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

type AuditRow = Prisma.AuditEventGetPayload<object>;
const toAudit = (r: AuditRow): FactoryEvent => ({
  id: r.id,
  type: r.type as FactoryEvent['type'],
  at: r.at.toISOString(),
  projectId: r.projectId,
  workflowId: r.workflowId,
  taskId: r.taskId,
  executionId: r.executionId,
  correlationId: r.correlationId,
  actor: r.actor,
  payloadVersion: 1,
  payload: r.payload as Record<string, unknown>,
});

const toPromptVersion = (
  r: Prisma.PromptVersionGetPayload<{ include: { promptTemplate: true } }>,
): PromptVersion => ({
  template: r.template,
  version: r.version,
  description: r.promptTemplate.description,
  variables: r.variables as string[],
  content: r.content,
  checksum: r.checksum,
  author: r.author,
  status: r.status as PromptVersion['status'],
  createdAt: r.createdAt.toISOString(),
});

type ReleaseRow = Prisma.ReleaseGetPayload<object>;
const toRelease = (r: ReleaseRow): Release => ({
  ...r,
  state: r.state as ReleaseState,
  artifacts: r.artifacts as unknown as Release['artifacts'],
  evidence: (r.evidence as unknown as Release['evidence']) ?? null,
  readiness: r.readiness as unknown as Release['readiness'],
  decidedAt: iso(r.decidedAt),
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});
const releaseData = (r: Partial<Release>) => {
  const { artifacts, evidence, readiness, decidedAt, createdAt: _, updatedAt: __, ...rest } = r;
  return {
    ...rest,
    ...(artifacts ? { artifacts: json(artifacts) } : {}),
    ...(evidence ? { evidence: json(evidence) } : {}),
    ...(readiness ? { readiness: json(readiness) } : {}),
    ...(decidedAt !== undefined ? { decidedAt: decidedAt ? new Date(decidedAt) : null } : {}),
  };
};
type DeploymentRow = Prisma.DeploymentGetPayload<object>;
const toDeployment = (d: DeploymentRow): Deployment => ({
  ...d,
  state: d.state as DeploymentState,
  readiness: d.readiness as unknown as Deployment['readiness'],
  config: d.config as unknown as Deployment['config'],
  decidedAt: iso(d.decidedAt),
  finishedAt: iso(d.finishedAt),
  createdAt: d.createdAt.toISOString(),
  updatedAt: d.updatedAt.toISOString(),
});
const deploymentData = (d: Partial<Deployment>) => {
  const { readiness, config, decidedAt, finishedAt, createdAt: _, updatedAt: __, ...rest } = d;
  return {
    ...rest,
    ...(readiness ? { readiness: json(readiness) } : {}),
    ...(config ? { config: json(config) } : {}),
    ...(decidedAt !== undefined ? { decidedAt: decidedAt ? new Date(decidedAt) : null } : {}),
    ...(finishedAt !== undefined ? { finishedAt: finishedAt ? new Date(finishedAt) : null } : {}),
  };
};

/** Retire first: the database allows one active version per template at any moment. */
async function activatePrompt(tx: Prisma.TransactionClient, template: string, version: number) {
  await tx.promptVersion.updateMany({
    where: { template, status: 'active', NOT: { version } },
    data: { status: 'retired' },
  });
  const done = await tx.promptVersion.updateMany({
    where: { template, version },
    data: { status: 'active' },
  });
  if (done.count !== 1) throw new FactoryError('NOT_FOUND', `prompt ${template} v${version}`);
}

/** PostgreSQL implementation of the control-plane store. */
export class PrismaFactoryStore implements FactoryStore {
  constructor(readonly prisma: PrismaClient) {}

  async createProject(p: Omit<ProjectRecord, 'createdAt' | 'archivedAt'>, audit: FactoryEvent) {
    const [r] = await this.prisma.$transaction([
      this.prisma.project.create({
        data: {
          id: p.id,
          slug: p.slug,
          name: p.name,
          description: p.description,
          repositoryPath: p.repositoryPath,
          defaultBranch: p.defaultBranch,
          gates: json(p.gates),
          integration: json(p.integration),
          scheduling: json(p.scheduling),
          budget: json(p.budget),
          sandbox: json(p.sandbox),
          scanners: json(p.scanners),
          quality: json(p.quality),
          delivery: json(p.delivery),
        },
      }),
      this.prisma.auditEvent.create({ data: auditData(audit) }),
    ]);
    return { ...p, archivedAt: null, id: r.id, createdAt: r.createdAt.toISOString() };
  }
  private toProject(r: Prisma.ProjectGetPayload<object>): ProjectRecord {
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      description: r.description,
      repositoryPath: r.repositoryPath,
      defaultBranch: r.defaultBranch,
      gates: r.gates as unknown as ProjectRecord['gates'],
      integration: IntegrationSchema.parse(r.integration),
      scheduling: SchedulingSchema.parse(r.scheduling),
      budget: BudgetSchema.parse(r.budget),
      sandbox: SandboxSchema.parse(r.sandbox),
      scanners: StoredScannersSchema.parse(r.scanners),
      quality: QualitySchema.parse(r.quality),
      delivery: DeliverySchema.parse(r.delivery),
      archivedAt: iso(r.archivedAt),
      createdAt: r.createdAt.toISOString(),
    };
  }
  async updateProject(id: string, patch: ProjectPatch) {
    const r = await this.prisma.project.update({
      where: { id },
      data: {
        ...(patch.scheduling ? { scheduling: json(patch.scheduling) } : {}),
        ...(patch.budget ? { budget: json(patch.budget) } : {}),
        ...(patch.sandbox ? { sandbox: json(patch.sandbox) } : {}),
        ...(patch.scanners ? { scanners: json(patch.scanners) } : {}),
        ...(patch.gates ? { gates: json(patch.gates) } : {}),
        ...(patch.quality ? { quality: json(patch.quality) } : {}),
        ...(patch.delivery ? { delivery: json(patch.delivery) } : {}),
        ...(patch.archivedAt !== undefined
          ? { archivedAt: patch.archivedAt ? new Date(patch.archivedAt) : null }
          : {}),
        ...(patch.integration ? { integration: json(patch.integration) } : {}),
      },
    });
    return this.toProject(r);
  }
  async projectUsage(projectId: string) {
    const a = await this.prisma.agentExecution.aggregate({
      where: { projectId },
      _sum: { costUsd: true, inputTokens: true, outputTokens: true },
      _count: { _all: true },
    });
    return {
      costUsd: Number(a._sum.costUsd ?? 0),
      tokens: (a._sum.inputTokens ?? 0) + (a._sum.outputTokens ?? 0),
      executions: a._count._all,
    };
  }
  async getProject(id: string) {
    const r = await this.prisma.project.findUnique({ where: { id } });
    return r ? this.toProject(r) : null;
  }
  async listProjects() {
    return (await this.prisma.project.findMany({ orderBy: { createdAt: 'asc' } })).map((r) =>
      this.toProject(r),
    );
  }

  async createTask(t: NewTask, initialAudit: FactoryEvent) {
    const id = initialAudit.taskId ?? randomUUID();
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          id,
          projectId: t.projectId,
          key: t.key,
          kind: t.kind,
          title: t.title,
          objective: t.objective,
          description: t.description,
          acceptanceCriteria: json(t.acceptanceCriteria),
          allowedPaths: json(t.allowedPaths),
          requiredTests: json(t.requiredTests),
          role: t.role,
          risk: t.risk,
          riskReasons: json(t.riskReasons),
          implementerProvider: t.implementerProvider,
          reviewerProvider: t.reviewerProvider,
          planning: t.planning,
          specificationId: t.specificationId ?? null,
          requirementIds: json(t.requirementIds ?? []),
          planRef: t.planRef ?? null,
          ...(t.workflow ? { workflow: json(t.workflow) } : {}),
          materials: json(t.materials ?? []),
          generated: t.generated ? json(t.generated) : Prisma.DbNull,
          generatedFrom: t.generatedFrom ? json(t.generatedFrom) : Prisma.DbNull,
          dependsOn: { create: t.dependsOn.map((d) => ({ dependsOnId: d })) },
        },
        include: TASK_INCLUDE,
      });
      await tx.auditEvent.create({ data: auditData({ ...initialAudit, taskId: id }) });
      return created;
    });
    return toTask(row);
  }
  async getTask(id: string) {
    const r = await this.prisma.task.findUnique({ where: { id }, include: TASK_INCLUDE });
    return r ? toTask(r) : null;
  }
  async listTasks(filter: { projectId?: string; state?: TaskState } = {}) {
    const rows = await this.prisma.task.findMany({
      where: {
        ...(filter.projectId ? { projectId: filter.projectId } : {}),
        ...(filter.state ? { state: filter.state } : {}),
      },
      include: TASK_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toTask);
  }
  async nextTaskKey(projectId: string) {
    const keys = await this.prisma.task.findMany({ where: { projectId }, select: { key: true } });
    return nextKeyAfter(keys.map((k) => k.key));
  }
  async transitionTask(
    id: string,
    from: TaskState,
    to: TaskState,
    audit: FactoryEvent,
    patch: Partial<TaskRecord> = {},
  ) {
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.task.updateMany({
        where: { id, state: from },
        data: { ...(taskPatch(patch) as Prisma.TaskUpdateManyMutationInput), state: to },
      });
      if (res.count !== 1) {
        const cur = await tx.task.findUnique({ where: { id }, select: { state: true } });
        throw new FactoryError(
          cur ? 'INVALID_TRANSITION' : 'NOT_FOUND',
          cur ? `task ${id} is ${cur.state}, expected ${from}` : `task ${id}`,
        );
      }
      await tx.auditEvent.create({ data: auditData(audit) });
      return toTask(await tx.task.findUniqueOrThrow({ where: { id }, include: TASK_INCLUDE }));
    });
  }
  async updateTask(
    id: string,
    patch: Partial<Omit<TaskRecord, 'id' | 'state'>>,
    expected?: { operationalPlan: string },
  ) {
    if (expected) {
      // One statement that looks and writes: a plan attached at the same time is never approved by it.
      const done = await this.prisma.task.updateMany({
        where: { id, operationalPlan: { path: ['id'], equals: expected.operationalPlan } },
        data: taskPatch(patch) as Prisma.TaskUpdateManyMutationInput,
      });
      if (done.count !== 1)
        throw new FactoryError('INVALID_TRANSITION', 'the plan was changed after you read it: read it again');
      return toTask(await this.prisma.task.findUniqueOrThrow({ where: { id }, include: TASK_INCLUDE }));
    }
    return toTask(
      await this.prisma.task.update({ where: { id }, data: taskPatch(patch), include: TASK_INCLUDE }),
    );
  }

  async getStep(taskId: string, runNumber: number, name: string, cycle: number) {
    const r = await this.prisma.workflowStep.findUnique({
      where: { taskId_runNumber_name_cycle: { taskId, runNumber, name, cycle } },
    });
    return r
      ? {
          taskId,
          runNumber,
          name,
          cycle,
          output: r.output as Record<string, unknown>,
          completedAt: r.completedAt.toISOString(),
        }
      : null;
  }
  async completeStep(s: Omit<StepRecord, 'completedAt'>) {
    const r = await this.prisma.workflowStep.upsert({
      where: {
        taskId_runNumber_name_cycle: {
          taskId: s.taskId,
          runNumber: s.runNumber,
          name: s.name,
          cycle: s.cycle,
        },
      },
      create: { ...s, output: json(s.output) },
      update: {},
    });
    return { ...s, output: r.output as Record<string, unknown>, completedAt: r.completedAt.toISOString() };
  }

  async createExecution(e: Omit<ExecutionRecord, 'finishedAt' | 'result' | 'status'>) {
    return toExecution(
      await this.prisma.agentExecution.create({
        data: {
          ...e,
          contextManifest: e.contextManifest ? json(e.contextManifest) : Prisma.JsonNull,
          prompts: e.prompts ? json(e.prompts) : Prisma.JsonNull,
          startedAt: new Date(e.startedAt),
          status: 'running',
        },
      }),
    );
  }
  async createKnowledge(k: NewKnowledge) {
    return toKnowledge(
      await this.prisma.$transaction(async (tx) => {
        const { skill, expiresAt, reviewAt, ...fields } = k;
        const row = await tx.knowledgeEntry.create({
          data: {
            ...fields,
            id: randomUUID(),
            appliesTo: json(k.appliesTo),
            roles: json(k.roles),
            taskKinds: json(k.taskKinds),
            tags: json(k.tags),
            provenance: json(k.provenance),
            expiresAt: expiresAt ? new Date(expiresAt) : null,
            reviewAt: reviewAt ? new Date(reviewAt) : null,
            ...(skill ? { skill: json(skill) } : {}),
          },
        });
        await keepVersion(tx, toKnowledge(row), k.createdBy, null);
        return row;
      }),
    );
  }
  async listKnowledgeVersions(entryId: string): Promise<KnowledgeVersionRecord[]> {
    const rows = await this.prisma.knowledgeVersion.findMany({
      where: { entryId },
      orderBy: { version: 'asc' },
    });
    return rows.map((r) => ({
      entryId: r.entryId,
      version: r.version,
      content: (r.content as unknown as KnowledgeVersionRecord['content']) ?? null,
      checksum: r.checksum,
      author: r.author,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
    }));
  }
  async deleteKnowledge(id: string, audit: FactoryEvent) {
    return toKnowledge(
      await this.prisma.$transaction(async (tx) => {
        const row = await lockKnowledge(tx, id);
        assertChangeable(toKnowledge(row));
        await tx.knowledgeVersion.updateMany({ where: { entryId: id }, data: { content: Prisma.DbNull } });
        await tx.auditEvent.create({ data: auditData(audit) });
        return tx.knowledgeEntry.update({
          where: { id },
          data: { body: '', skill: Prisma.DbNull, status: 'deleted' },
        });
      }),
    );
  }
  async getKnowledge(id: string) {
    const r = await this.prisma.knowledgeEntry.findUnique({ where: { id } });
    return r ? toKnowledge(r) : null;
  }
  async listKnowledge(filter: {
    projectId: string;
    status?: KnowledgeRecord['status'];
    kind?: KnowledgeRecord['kind'];
  }) {
    const rows = await this.prisma.knowledgeEntry.findMany({
      where: {
        projectId: filter.projectId,
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.kind ? { kind: filter.kind } : {}),
      },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toKnowledge);
  }
  async updateKnowledge(
    id: string,
    patch: KnowledgePatch,
    by: { author: string; reason?: string | null; expected?: number },
  ) {
    const data: Prisma.KnowledgeEntryUpdateInput = {};
    if (patch.kind !== undefined) data.kind = patch.kind;
    if (patch.title !== undefined) data.title = patch.title;
    if (patch.body !== undefined) data.body = patch.body;
    if (patch.status !== undefined) data.status = patch.status;
    if (patch.appliesTo !== undefined) data.appliesTo = json(patch.appliesTo);
    if (patch.roles !== undefined) data.roles = json(patch.roles);
    if (patch.taskKinds !== undefined) data.taskKinds = json(patch.taskKinds);
    if (patch.tags !== undefined) data.tags = json(patch.tags);
    if (patch.provenance !== undefined) data.provenance = json(patch.provenance);
    if (patch.expiresAt !== undefined) data.expiresAt = patch.expiresAt ? new Date(patch.expiresAt) : null;
    if (patch.reviewAt !== undefined) data.reviewAt = patch.reviewAt ? new Date(patch.reviewAt) : null;
    if (patch.confirmedAt !== undefined) data.confirmedAt = patch.confirmedAt;
    if (patch.skill !== undefined) data.skill = patch.skill ? json(patch.skill) : Prisma.DbNull;
    return toKnowledge(
      await this.prisma.$transaction(async (tx) => {
        // Locked, so two edits at the same time get two versions instead of one overwriting the other.
        const before = toKnowledge(await lockKnowledge(tx, id));
        assertChangeable(before, by.expected);
        const row = await tx.knowledgeEntry.update({ where: { id }, data });
        if (sameContent(before, toKnowledge(row))) return row;
        const next = await tx.knowledgeEntry.update({
          where: { id },
          data: { version: { increment: 1 } },
        });
        await keepVersion(tx, toKnowledge(next), by.author, by.reason ?? null);
        return next;
      }),
    );
  }
  async finishExecution(id: string, result: AgentExecutionResult) {
    const u = result.usage;
    return toExecution(
      await this.prisma.agentExecution.update({
        where: { id },
        data: {
          status: result.status,
          finishedAt: new Date(),
          result: json(result),
          costUsd: u.costUsd ?? null,
          inputTokens: u.inputTokens ?? null,
          outputTokens: u.outputTokens ?? null,
          usageSource: u.source,
        },
      }),
    );
  }
  async getExecution(id: string) {
    const r = await this.prisma.agentExecution.findUnique({ where: { id } });
    return r ? toExecution(r) : null;
  }
  async listExecutions(taskId: string) {
    return (
      await this.prisma.agentExecution.findMany({ where: { taskId }, orderBy: { startedAt: 'asc' } })
    ).map(toExecution);
  }
  async listSpecificationExecutions(specificationId: string) {
    return (
      await this.prisma.agentExecution.findMany({
        where: { specificationId },
        orderBy: { startedAt: 'asc' },
      })
    ).map(toExecution);
  }

  async createSpecification(s: NewSpecification, audit: FactoryEvent) {
    const row = await this.prisma.$transaction(async (tx) => {
      const { sources, intake, decisions, ...fields } = s;
      const created = await tx.specification.create({
        data: {
          ...fields,
          sources: json(sources ?? []),
          decisions: json(decisions ?? []),
          ...(intake ? { intake: json(intake) } : {}),
        },
      });
      await tx.auditEvent.create({ data: auditData(audit) });
      return created;
    });
    return toSpecification(row);
  }
  async getSpecification(id: string) {
    const r = await this.prisma.specification.findUnique({ where: { id } });
    return r ? toSpecification(r) : null;
  }
  async listSpecifications(filter: { projectId?: string; state?: SpecificationState } = {}) {
    return (
      await this.prisma.specification.findMany({
        where: {
          ...(filter.projectId ? { projectId: filter.projectId } : {}),
          ...(filter.state ? { state: filter.state } : {}),
        },
        orderBy: { createdAt: 'asc' },
      })
    ).map(toSpecification);
  }
  async nextSpecificationKey(projectId: string) {
    const rows = await this.prisma.specification.findMany({ where: { projectId }, select: { key: true } });
    return nextSpecKeyAfter(rows.map((r) => r.key));
  }
  async transitionSpecification(
    id: string,
    from: SpecificationState,
    to: SpecificationState,
    audit: FactoryEvent,
    patch: Partial<SpecificationRecord> = {},
    guard?: { runNumber: number; revision?: number },
  ) {
    const data: Prisma.SpecificationUpdateManyMutationInput = { state: to, waiting: Prisma.DbNull };
    if (patch.runNumber !== undefined) data.runNumber = patch.runNumber;
    if (patch.stages !== undefined) data.stages = json(patch.stages);
    if (patch.edit !== undefined) data.edit = patch.edit ? json(patch.edit) : Prisma.DbNull;
    if (patch.decisions !== undefined) data.decisions = json(patch.decisions);
    if (patch.revision !== undefined) data.revision = patch.revision;
    if (patch.check !== undefined) data.editCheck = patch.check ? json(patch.check) : Prisma.DbNull;
    if (patch.outcome !== undefined) data.outcome = json(patch.outcome);
    if (patch.createdTaskIds !== undefined) data.createdTaskIds = json(patch.createdTaskIds);
    if (patch.decidedBy !== undefined) data.decidedBy = patch.decidedBy;
    if (patch.decidedAt !== undefined) data.decidedAt = patch.decidedAt ? new Date(patch.decidedAt) : null;
    if (patch.decisionNote !== undefined) data.decisionNote = patch.decisionNote;
    const row = await this.prisma.$transaction(async (tx) => {
      const res = await tx.specification.updateMany({
        where: {
          id,
          state: from,
          ...(guard ? { runNumber: guard.runNumber } : {}),
          ...(guard?.revision !== undefined ? { revision: guard.revision } : {}),
        },
        data,
      });
      if (res.count !== 1) {
        const cur = await tx.specification.findUnique({
          where: { id },
          select: { state: true, key: true, runNumber: true, revision: true },
        });
        if (!cur) throw new FactoryError('NOT_FOUND', `specification ${id}`);
        throw new FactoryError(
          'INVALID_TRANSITION',
          cur.state !== from
            ? `specification ${cur.key} is ${cur.state}, expected ${from}`
            : cur.runNumber !== guard?.runNumber
              ? `specification ${cur.key} is in run ${cur.runNumber}, not run ${guard?.runNumber}`
              : editedSince(cur.key, cur.revision, guard.revision ?? 0),
        );
      }
      await tx.auditEvent.create({ data: auditData(audit) });
      return tx.specification.findUniqueOrThrow({ where: { id } });
    });
    return toSpecification(row);
  }
  async saveSpecificationEdit(
    id: string,
    runNumber: number,
    expected: number,
    edit: SpecificationEdit,
    decisions: OwnerDecision[],
    audit: FactoryEvent,
  ) {
    return this.transitionSpecification(
      id,
      'REVIEW_PENDING',
      'REVIEW_PENDING',
      audit,
      { edit, decisions, revision: expected + 1, check: null },
      { runNumber, revision: expected },
    );
  }
  async saveSpecificationCheck(id: string, runNumber: number, check: SpecificationCheck) {
    const res = await this.prisma.specification.updateMany({
      where: { id, state: 'REVIEW_PENDING', runNumber, revision: check.revision },
      data: { editCheck: json(check) },
    });
    return res.count === 1 ? this.getSpecification(id) : null;
  }
  async setSpecificationWaiting(seen: SpecificationVersion, waiting: Waiting | null) {
    const { id, state, runNumber, revision } = seen;
    const res = await this.prisma.specification.updateMany({
      where: { id, state, runNumber, revision },
      data: { waiting: waiting ? json(waiting) : Prisma.DbNull },
    });
    return res.count === 1 ? this.getSpecification(id) : null;
  }
  async saveSpecificationStage(
    id: string,
    runNumber: number,
    stage: SpecificationStage,
    record: SpecificationStageRecord,
  ) {
    // jsonb_set under a compare-and-set on state and run: a stale run cannot write into a new one.
    // The row is read back in the same transaction, under the UPDATE's row lock: a concurrent cancel or
    // rerun waits for the commit, so the record returned is exactly the one checkpointed.
    const row = await this.prisma.$transaction(async (tx) => {
      const n = await tx.$executeRaw`
        UPDATE "Specification"
           SET stages = jsonb_set(stages, ARRAY[${stage}]::text[], ${JSON.stringify(record)}::jsonb, true),
               "updatedAt" = now()
         WHERE id = ${id}::uuid AND state = 'DRAFTING' AND "runNumber" = ${runNumber}`;
      return n === 1 ? tx.specification.findUniqueOrThrow({ where: { id } }) : null;
    });
    return row ? toSpecification(row) : null;
  }

  async saveGateResults(taskId: string, runNumber: number, cycle: number, results: GateResult[]) {
    const recs: GateRecord[] = results.map((result) => ({
      id: randomUUID(),
      taskId,
      runNumber,
      cycle,
      result,
      createdAt: new Date().toISOString(),
    }));
    await this.prisma.qualityGateResult.createMany({
      data: recs.map((r) => ({
        id: r.id,
        taskId,
        runNumber,
        cycle,
        gate: r.result.gate,
        status: r.result.status,
        blocking: r.result.blocking,
        result: json(r.result),
      })),
    });
    return recs;
  }
  async listGateResults(taskId: string) {
    const rows = await this.prisma.qualityGateResult.findMany({
      where: { taskId },
      orderBy: [{ createdAt: 'asc' }, { gate: 'asc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      taskId,
      runNumber: r.runNumber,
      cycle: r.cycle,
      result: r.result as GateResult,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async saveReview(r: Omit<ReviewRecord, 'id' | 'createdAt'>) {
    const id = randomUUID();
    const row = await this.prisma.review.create({
      data: {
        id,
        taskId: r.taskId,
        executionId: r.executionId,
        provider: r.provider,
        runNumber: r.runNumber,
        cycle: r.cycle,
        verdict: r.review.verdict,
        review: json(r.review),
        ...(r.verification ? { verification: json(r.verification) } : {}),
        findings: {
          create: r.review.findings.map((f) => ({
            id: randomUUID(),
            findingId: f.id,
            severity: f.severity,
            category: f.category,
            file: f.file,
            lineStart: f.lineStart,
            description: f.description,
            evidence: f.evidence,
            recommendation: f.recommendation,
            verification: r.verification?.find((v) => v.findingId === f.id)?.verdict ?? null,
          })),
        },
      },
    });
    return { ...r, id, createdAt: row.createdAt.toISOString() };
  }
  async listReviews(taskId: string) {
    const rows = await this.prisma.review.findMany({ where: { taskId }, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => ({
      id: r.id,
      taskId,
      executionId: r.executionId,
      provider: r.provider as ReviewRecord['provider'],
      runNumber: r.runNumber,
      cycle: r.cycle,
      review: r.review as ReviewRecord['review'],
      verification: (r.verification as ReviewRecord['verification']) ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async createApproval(
    a: Omit<ApprovalRecord, 'id' | 'createdAt' | 'status' | 'decidedBy' | 'decidedAt' | 'decisionNote'>,
  ) {
    return toApproval(
      await this.prisma.approval.create({
        data: { ...a, id: randomUUID(), evidence: json(a.evidence), expiresAt: new Date(a.expiresAt) },
      }),
    );
  }
  async getApproval(id: string) {
    const r = await this.prisma.approval.findUnique({ where: { id } });
    return r ? toApproval(r) : null;
  }
  async listApprovals(filter: { status?: ApprovalRecord['status']; taskId?: string } = {}) {
    const rows = await this.prisma.approval.findMany({
      where: {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.taskId ? { taskId: filter.taskId } : {}),
      },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toApproval);
  }
  async decideApproval(
    id: string,
    status: 'approved' | 'rejected' | 'expired',
    by: string,
    note: string | null,
    effects: ApprovalEffects = {},
  ) {
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.approval.updateMany({
        where: { id, status: 'pending' },
        data: { status, decidedBy: by, decidedAt: new Date(), decisionNote: note },
      });
      if (res.count !== 1) throw new FactoryError('VALIDATION_FAILED', `approval ${id} is not pending`);
      for (const t of effects.transitions ?? []) {
        const moved = await tx.task.updateMany({
          where: { id: t.taskId, state: t.from },
          data: { state: t.to },
        });
        if (moved.count !== 1)
          throw new FactoryError(
            'INVALID_TRANSITION',
            `task ${t.taskId} is not ${t.from}; approval decision rolled back`,
          );
        await tx.auditEvent.create({ data: auditData(t.audit) });
      }
      for (const e of effects.events ?? []) await tx.auditEvent.create({ data: auditData(e) });
      return toApproval(await tx.approval.findUniqueOrThrow({ where: { id } }));
    });
  }

  async getSetting(key: string): Promise<SettingRecord | null> {
    const r = await this.prisma.factorySetting.findUnique({ where: { key } });
    return r ? toSetting(r) : null;
  }
  async saveSetting(
    key: string,
    value: unknown,
    expectedVersion: number,
    actor: string,
    audit: FactoryEvent,
  ) {
    const conflict = (current: number) =>
      new FactoryError(
        'INVALID_TRANSITION',
        `setting ${key} changed since it was read (version ${current}, expected ${expectedVersion})`,
        {
          current,
          expected: expectedVersion,
        },
      );
    try {
      return await this.prisma.$transaction(async (tx) => {
        const data = { value: json(value), updatedAt: new Date(), updatedBy: actor };
        if (expectedVersion === 0) {
          // Unique key: a concurrent first save fails with P2002 below.
          await tx.factorySetting.create({ data: { key, version: 1, ...data } });
        } else {
          const { count } = await tx.factorySetting.updateMany({
            where: { key, version: expectedVersion },
            data: { ...data, version: { increment: 1 } },
          });
          if (count === 0) {
            const now = await tx.factorySetting.findUnique({ where: { key } });
            throw conflict(now?.version ?? 0);
          }
        }
        await tx.auditEvent.create({ data: auditData(audit) });
        return toSetting((await tx.factorySetting.findUnique({ where: { key } }))!);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const now = await this.prisma.factorySetting.findUnique({ where: { key } });
        throw conflict(now?.version ?? 0);
      }
      throw e;
    }
  }

  async acceptFinding({ accepted: a, ...finding }: AcceptedFinding, audit: FactoryEvent) {
    const data = {
      id: a.id,
      finding: json(finding),
      reason: a.reason,
      until: a.until,
      acceptedBy: a.by,
      acceptedAt: new Date(a.at),
    };
    const key = { projectId: a.projectId, fingerprint: finding.fingerprint };
    await this.prisma.$transaction([
      this.prisma.acceptedFinding.upsert({
        where: { projectId_fingerprint: key },
        create: { ...data, ...key },
        update: data,
      }),
      this.prisma.auditEvent.create({ data: auditData(audit) }),
    ]);
  }
  async withdrawAcceptedFinding(projectId: string, id: string, audit: FactoryEvent) {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.acceptedFinding.deleteMany({ where: { id, projectId } });
      if (count) await tx.auditEvent.create({ data: auditData(audit) });
      return count > 0;
    });
  }
  async listAcceptedFindings(projectId: string): Promise<AcceptedFinding[]> {
    const rows = await this.prisma.acceptedFinding.findMany({
      where: { projectId },
      orderBy: { acceptedAt: 'asc' },
    });
    return rows.map((r) => ({
      ...(r.finding as GateFinding),
      accepted: {
        id: r.id,
        projectId,
        reason: r.reason,
        until: r.until,
        by: r.acceptedBy,
        at: r.acceptedAt.toISOString(),
      },
    }));
  }

  async appendAudit(e: FactoryEvent) {
    await this.prisma.auditEvent.create({ data: auditData(e) });
  }
  async createRelease(r: Release, audit: FactoryEvent, job?: SubjectJob) {
    const [row] = await this.prisma.$transaction([
      this.prisma.release.create({ data: releaseData(r) as Prisma.ReleaseUncheckedCreateInput }),
      this.prisma.auditEvent.create({ data: auditData(audit) }),
      ...(job ? [this.prisma.job.create({ data: { id: randomUUID(), ...job } })] : []),
    ]);
    return toRelease(row);
  }
  async getRelease(id: string) {
    const r = await this.prisma.release.findUnique({ where: { id } });
    return r ? toRelease(r) : null;
  }
  async listReleases(projectId: string) {
    return (await this.prisma.release.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } })).map(
      toRelease,
    );
  }
  async transitionRelease(
    id: string,
    from: ReleaseState,
    patch: Partial<Release>,
    audit: FactoryEvent,
    seen?: string,
  ) {
    return toRelease(
      await this.prisma.$transaction(async (tx) => {
        const done = await tx.release.updateMany({
          where: { id, state: from, ...(seen !== undefined ? { updatedAt: new Date(seen) } : {}) },
          data: releaseData(patch),
        });
        const row = await tx.release.findUnique({ where: { id } });
        if (!row) throw new FactoryError('NOT_FOUND', `release ${id}`);
        if (done.count !== 1)
          throw new FactoryError(
            'INVALID_TRANSITION',
            row.state === from
              ? editedRelease(row.version)
              : `release ${row.version} is ${row.state}, expected ${from}`,
          );
        await tx.auditEvent.create({ data: auditData(audit) });
        return row;
      }),
    );
  }
  async createDeployment(d: Deployment, audit: FactoryEvent) {
    const [row] = await this.prisma.$transaction([
      this.prisma.deployment.create({ data: deploymentData(d) as Prisma.DeploymentUncheckedCreateInput }),
      this.prisma.auditEvent.create({ data: auditData(audit) }),
    ]);
    return toDeployment(row);
  }
  async getDeployment(id: string) {
    const d = await this.prisma.deployment.findUnique({ where: { id } });
    return d ? toDeployment(d) : null;
  }
  async listDeployments(projectId: string) {
    return (
      await this.prisma.deployment.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } })
    ).map(toDeployment);
  }
  async transitionDeployment(
    id: string,
    from: DeploymentState,
    patch: Partial<Deployment>,
    audit: FactoryEvent,
    job?: SubjectJob,
  ) {
    try {
      return toDeployment(
        await this.prisma.$transaction(async (tx) => {
          const done = await tx.deployment.updateMany({
            where: { id, state: from },
            data: deploymentData(patch),
          });
          const row = await tx.deployment.findUnique({ where: { id } });
          if (!row) throw new FactoryError('NOT_FOUND', `deployment ${id}`);
          if (done.count !== 1)
            throw new FactoryError('INVALID_TRANSITION', `this deployment is ${row.state}, expected ${from}`);
          await tx.auditEvent.create({ data: auditData(audit) });
          if (job) await tx.job.create({ data: { id: randomUUID(), ...job } });
          return row;
        }),
      );
    } catch (e) {
      // The database itself allows one running deployment per environment.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new FactoryError('INVALID_TRANSITION', 'another deployment to this environment is running');
      throw e;
    }
  }

  async listPromptVersions() {
    const rows = await this.prisma.promptVersion.findMany({
      include: { promptTemplate: true },
      orderBy: [{ template: 'asc' }, { version: 'asc' }],
    });
    return rows.map(toPromptVersion);
  }
  async seedPrompts(templates: PromptSeed[]) {
    const upToDate = (versions: PromptVersion[]) =>
      templates.every(
        (t) =>
          seedAction(
            t.checksum,
            versions.filter((v) => v.template === t.id),
          ).kind === 'none',
      );
    if (upToDate(await this.listPromptVersions())) return;
    await this.prisma.$transaction(async (tx) => {
      // Two API processes may start together: one seeds, the other then finds nothing to do.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('factory.prompts'))`;
      for (const t of templates) {
        const stored = (
          await tx.promptVersion.findMany({ where: { template: t.id }, include: { promptTemplate: true } })
        ).map(toPromptVersion);
        const action = seedAction(t.checksum, stored);
        if (action.kind === 'none') continue;
        if (action.kind === 'insert') {
          await tx.promptTemplate.upsert({
            where: { id: t.id },
            create: { id: t.id, description: t.description },
            update: { description: t.description },
          });
          await tx.promptVersion.create({
            data: {
              template: t.id,
              version: action.version,
              variables: t.variables,
              content: t.content,
              checksum: t.checksum,
              author: REPOSITORY_AUTHOR,
              status: 'candidate',
            },
          });
          if (action.status === 'candidate') continue;
        }
        await activatePrompt(tx, t.id, action.version);
      }
    });
  }
  async activatePromptVersion(template: string, version: number) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('factory.prompts'))`;
      await activatePrompt(tx, template, version);
    });
  }
  async pinPrompts(ownerId: string, runNumber: number, pins: PromptPins) {
    await this.prisma.promptPin.createMany({ data: [{ ownerId, runNumber, pins }], skipDuplicates: true });
    const row = await this.prisma.promptPin.findUniqueOrThrow({
      where: { ownerId_runNumber: { ownerId, runNumber } },
    });
    return row.pins as PromptPins;
  }

  async createProposal({ createdAt, updatedAt, expected, approval, ...p }: Proposal, audit: FactoryEvent) {
    await this.prisma.$transaction([
      this.prisma.improvementProposal.create({
        data: {
          ...p,
          expected: expected ?? Prisma.DbNull,
          approval: approval ?? Prisma.DbNull,
          createdAt: new Date(createdAt),
          updatedAt: new Date(updatedAt),
        },
      }),
      this.prisma.auditEvent.create({ data: auditData(audit) }),
    ]);
  }

  async updateProposal(id: string, from: Proposal['state'], patch: Partial<Proposal>, audit: FactoryEvent) {
    const { createdAt: _c, updatedAt, expected, approval, ...p } = patch;
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.improvementProposal.updateMany({
        where: { id, state: from },
        data: {
          ...p,
          ...(expected !== undefined ? { expected: expected ?? Prisma.DbNull } : {}),
          ...(approval !== undefined ? { approval: approval ?? Prisma.DbNull } : {}),
          ...(updatedAt ? { updatedAt: new Date(updatedAt) } : {}),
        },
      });
      if (count) await tx.auditEvent.create({ data: auditData(audit) });
      return count > 0;
    });
  }

  async listProposals(): Promise<Proposal[]> {
    const rows = await this.prisma.improvementProposal.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map(
      (r) =>
        ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() }) as Proposal,
    );
  }

  async promotePrompt(
    candidate: Omit<PromptVersion, 'version' | 'status' | 'createdAt'>,
    promotion: Omit<Promotion, 'version' | 'template' | 'checksum'>,
    audit: FactoryEvent,
    claim?: { proposalId: string; baseChecksum: string },
  ): Promise<Promotion | null> {
    const { template, checksum, content, variables, description, author } = candidate;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('factory.prompts'))`;
      if (claim) {
        const active = await tx.promptVersion.findFirst({ where: { template, status: 'active' } });
        if (active?.checksum !== claim.baseChecksum) return null;
        const { count } = await tx.improvementProposal.updateMany({
          where: { id: claim.proposalId, state: 'approved' },
          data: { state: 'promoted', updatedAt: new Date(promotion.promotedAt) },
        });
        if (!count) return null;
      }
      const stored = await tx.promptVersion.findMany({ where: { template } });
      let version = stored.find((v) => v.checksum === checksum)?.version;
      if (version === undefined) {
        version = Math.max(0, ...stored.map((v) => v.version)) + 1;
        await tx.promptTemplate.upsert({
          where: { id: template },
          create: { id: template, description },
          update: {},
        });
        await tx.promptVersion.create({
          data: { template, version, variables, content, checksum, author, status: 'candidate' },
        });
      }
      await activatePrompt(tx, template, version);
      const done = { ...promotion, template, version, checksum };
      await tx.promotion.create({
        data: {
          ...done,
          promotedAt: new Date(done.promotedAt),
          rolledBackAt: done.rolledBackAt ? new Date(done.rolledBackAt) : null,
        },
      });
      await tx.auditEvent.create({ data: auditData(audit) });
      return done;
    });
  }

  async listPromotions(): Promise<Promotion[]> {
    const rows = await this.prisma.promotion.findMany({ orderBy: { promotedAt: 'asc' } });
    return rows.map((r) => ({
      ...r,
      promotedAt: r.promotedAt.toISOString(),
      rolledBackAt: r.rolledBackAt?.toISOString() ?? null,
    }));
  }

  async savePatterns(patterns: Pattern[], audit: FactoryEvent) {
    await this.prisma.$transaction([
      ...patterns.map(({ firstSeenAt, lastSeenAt, ...p }) => {
        const data = { ...p, firstSeenAt: new Date(firstSeenAt), lastSeenAt: new Date(lastSeenAt) };
        // Two scans may find the same new problem at once: the first stored it, the other adds to it.
        const {
          id: _id,
          status: _status,
          dismissedBy: _by,
          dismissReason: _reason,
          firstSeenAt: _first,
          ...seen
        } = data;
        const where = { projectId_signature: { projectId: p.projectId, signature: p.signature } };
        return this.prisma.pattern.upsert({ where, create: data, update: seen });
      }),
      this.prisma.auditEvent.create({ data: auditData(audit) }),
    ]);
  }
  async dismissPattern(id: string, by: string, reason: string, audit: FactoryEvent) {
    await this.prisma.$transaction([
      this.prisma.pattern.update({
        where: { id },
        data: { status: 'dismissed', dismissedBy: by, dismissReason: reason },
      }),
      this.prisma.auditEvent.create({ data: auditData(audit) }),
    ]);
  }
  async listPatterns(filter: { projectId?: string } = {}): Promise<Pattern[]> {
    const rows = await this.prisma.pattern.findMany({ where: filter, orderBy: { firstSeenAt: 'asc' } });
    return rows.map(
      (r) =>
        ({
          ...r,
          firstSeenAt: r.firstSeenAt.toISOString(),
          lastSeenAt: r.lastSeenAt.toISOString(),
        }) as Pattern,
    );
  }

  async addCauseLabels(labels: CauseLabel[], audit: FactoryEvent) {
    await this.prisma.$transaction([
      this.prisma.causeLabel.createMany({
        data: labels.map((l) => ({ ...l, createdAt: new Date(l.createdAt) })),
      }),
      this.prisma.auditEvent.create({ data: auditData(audit) }),
    ]);
  }
  async listCauseLabels(taskId: string): Promise<CauseLabel[]> {
    const rows = await this.prisma.causeLabel.findMany({ where: { taskId }, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }) as CauseLabel);
  }

  /** Read by PostgreSQL into small rows: texts, findings and logs never leave the database. */
  async outcomeFacts(filter: { projectId?: string } = {}): Promise<OutcomeFacts> {
    const project = (column: string) =>
      filter.projectId ? Prisma.sql`AND ${Prisma.raw(column)} = ${filter.projectId}` : Prisma.empty;
    const utc = (column: string) => Prisma.raw(`to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);
    const [tasks, executions, reviews, events] = await Promise.all([
      this.prisma.$queryRaw<TaskFact[]>`
        SELECT t.id::text, t."projectId"::text, t.key, t.title, t.kind, t.risk, t.role, t.state::text,
               ${utc('t."createdAt"')} AS "createdAt",
               (t.generated IS NOT NULL AND jsonb_typeof(t.generated) <> 'null') AS generated
        FROM "Task" t WHERE true ${project('t."projectId"::text')} ORDER BY t."createdAt", t.id`,
      this.prisma.$queryRaw<Array<Omit<ExecutionFact, 'tokens'> & { tokens: number | null }>>`
        SELECT e.id::text, e."taskId"::text, e.provider, e."providerVersion" AS version, e.mode, e."runNumber",
               e.cycle, e.status, e.result->'error'->>'code' AS "errorCode",
               ${utc('e."startedAt"')} AS "startedAt",
               e."costUsd"::float8 AS "costUsd",
               CASE WHEN e."inputTokens" IS NULL AND e."outputTokens" IS NULL THEN NULL
                    ELSE COALESCE(e."inputTokens", 0)::float8 + COALESCE(e."outputTokens", 0)
                         -- Claude reports cached input apart; Codex counts it in its input.
                         + CASE WHEN e.provider = 'claude-code'
                                THEN COALESCE((e.result->'usage'->>'cachedInputTokens')::float8, 0) ELSE 0 END
                    END AS tokens,
               COALESCE(a.payload->>'model', e.result->'usage'->>'model') AS model,
               a.payload->>'effort' AS effort,
               COALESCE((SELECT array_agg((p->>'template') || '@' || (p->>'version') ORDER BY i)
                         FROM jsonb_array_elements(CASE jsonb_typeof(e.prompts) WHEN 'array' THEN e.prompts ELSE '[]' END)
                              WITH ORDINALITY AS x(p, i)
                         WHERE p->>'version' IS NOT NULL), '{}') AS prompts
        FROM "AgentExecution" e
        LEFT JOIN "AuditEvent" a ON a."executionId" = e.id::text AND a.type = 'agent.execution.started'
        WHERE e."taskId" IS NOT NULL ${project('e."projectId"::text')} ORDER BY e."startedAt", e.id`,
      this.prisma.$queryRaw<
        Array<{
          taskId: string;
          executionId: string;
          runNumber: number;
          cycle: number;
          at: string;
          findings: Parameters<typeof reviewFact>[1] | null;
          verification: Parameters<typeof reviewFact>[2];
        }>
      >`
        SELECT r."taskId"::text, r."executionId"::text, r."runNumber", r.cycle, ${utc('r."createdAt"')} AS at,
               (SELECT jsonb_agg(jsonb_build_object('id', f->'id', 'severity', f->'severity', 'late', f->'late'))
                FROM jsonb_array_elements(r.review->'findings') f) AS findings,
               CASE jsonb_typeof(r.verification) WHEN 'array' THEN
                 (SELECT jsonb_agg(jsonb_build_object('findingId', v->'findingId', 'verdict', v->'verdict'))
                  FROM jsonb_array_elements(r.verification) v) END AS verification
        FROM "Review" r JOIN "Task" t ON t.id = r."taskId"
        WHERE true ${project('t."projectId"::text')} ORDER BY r."createdAt", r.id`,
      this.prisma.$queryRaw<EventFact[]>`
        SELECT a."taskId", a.type, ${utc('a.at')} AS at, a.actor, a.payload->>'to' AS "to",
               CASE jsonb_typeof(a.payload->'newRun') WHEN 'number' THEN (a.payload->>'newRun')::int END AS "newRun",
               a.payload->>'type' AS job
        FROM "AuditEvent" a
        WHERE a."taskId" IS NOT NULL AND a.type IN (${Prisma.join([...OUTCOME_EVENTS])})
              ${project('a."projectId"')} ORDER BY a.seq`,
    ]);
    return {
      tasks,
      executions,
      reviews: reviews.map(({ findings, verification, ...r }) => reviewFact(r, findings ?? [], verification)),
      events,
    };
  }

  async listAudit(filter: { taskId?: string; projectId?: string; limit?: number }) {
    const rows = await this.prisma.auditEvent.findMany({
      where: {
        ...(filter.taskId ? { taskId: filter.taskId } : {}),
        ...(filter.projectId ? { projectId: filter.projectId } : {}),
      },
      orderBy: { seq: 'desc' },
      take: filter.limit ?? 500,
    });
    return rows.reverse().map(toAudit);
  }

  async enqueueJob(j: {
    type: JobType;
    taskId?: string;
    specificationId?: string;
    subjectId?: string;
    idempotencyKey: string;
    maxAttempts?: number;
    priority?: number;
  }) {
    if ([j.taskId, j.specificationId, j.subjectId].filter((x) => x !== undefined).length !== 1)
      throw new FactoryError(
        'VALIDATION_FAILED',
        'a job belongs to exactly one task, specification or release',
      );
    const r = await this.prisma.job.upsert({
      where: { idempotencyKey: j.idempotencyKey },
      create: {
        id: randomUUID(),
        type: j.type,
        taskId: j.taskId ?? null,
        specificationId: j.specificationId ?? null,
        subjectId: j.subjectId ?? null,
        idempotencyKey: j.idempotencyKey,
        maxAttempts: j.maxAttempts ?? 3,
        priority: j.priority ?? 0,
      },
      update: {},
    });
    return toJob(r);
  }
  async createEvaluationRun(
    run: EvaluationRunRecord,
    results: EvaluationResultRecord[],
    audit: FactoryEvent,
    job: Parameters<FactoryStore['createEvaluationRun']>[3],
  ) {
    await this.prisma.$transaction([
      this.prisma.job.create({ data: { id: randomUUID(), maxAttempts: 3, ...job } }),
      this.prisma.evaluationRun.create({
        data: {
          id: run.id,
          dataset: run.dataset,
          version: run.version,
          checksum: run.checksum,
          request: json(run.request),
          cases: json(run.cases),
          status: run.status,
          createdBy: run.createdBy,
          createdAt: new Date(run.createdAt),
        },
      }),
      this.prisma.evaluationResult.createMany({
        data: results.map(({ evidence: _none, tries, spent, ...r }) => ({
          ...r,
          tries: json(tries),
          spent: json(spent),
        })),
      }),
      this.prisma.auditEvent.create({ data: auditData(audit) }),
    ]);
    return (await this.getEvaluationRun(run.id))!;
  }
  async getEvaluationRun(id: string) {
    const r = await this.prisma.evaluationRun.findUnique({ where: { id } });
    return r ? toEvaluationRun(r) : null;
  }
  async listEvaluationRuns() {
    const rows = await this.prisma.evaluationRun.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map(toEvaluationRun);
  }
  async updateEvaluationRun(
    id: string,
    from: readonly EvaluationRunRecord['status'][],
    patch: Partial<Pick<EvaluationRunRecord, 'status' | 'stopReason' | 'pausedUntil' | 'finishedAt'>>,
    audit?: FactoryEvent,
  ) {
    const { pausedUntil, finishedAt, ...rest } = patch;
    const date = (v: string | null) => (v === null ? null : new Date(v));
    const changed = await this.prisma.$transaction(async (tx) => {
      const res = await tx.evaluationRun.updateMany({
        where: { id, status: { in: [...from] } },
        data: {
          ...rest,
          ...(pausedUntil !== undefined ? { pausedUntil: date(pausedUntil) } : {}),
          ...(finishedAt !== undefined ? { finishedAt: date(finishedAt) } : {}),
        },
      });
      if (res.count && audit) await tx.auditEvent.create({ data: auditData(audit) });
      return res.count;
    });
    return changed ? this.getEvaluationRun(id) : null;
  }
  async listEvaluationResults(runId: string) {
    const rows = await this.prisma.evaluationResult.findMany({
      where: { runId },
      orderBy: { position: 'asc' },
    });
    return rows.map((r): EvaluationResultRecord => ({
      ...r,
      status: r.status as EvaluationResultRecord['status'],
      tries: r.tries as unknown as EvaluationResultRecord['tries'],
      spent: r.spent as unknown as EvaluationResultRecord['spent'],
      evidence: r.evidence as unknown as EvaluationResultRecord['evidence'],
    }));
  }
  async updateEvaluationResult(
    id: string,
    patch: Partial<Pick<EvaluationResultRecord, 'status' | 'tries' | 'spent' | 'evidence'>>,
  ) {
    const { status, tries, spent, evidence } = patch;
    await this.prisma.evaluationResult.update({
      where: { id },
      data: {
        ...(status ? { status } : {}),
        ...(tries ? { tries: json(tries) } : {}),
        ...(spent ? { spent: json(spent) } : {}),
        ...(evidence ? { evidence: json(evidence) } : {}),
      },
    });
  }
  async pastUsage(provider: ProviderId, mode: ExecutionMode, limit: number) {
    const rows = await this.prisma.agentExecution.findMany({
      where: { provider, mode, status: 'succeeded' },
      orderBy: { startedAt: 'desc' },
      take: limit,
      select: { result: true },
    });
    return rows.flatMap((r) => {
      const u = (r.result as unknown as AgentExecutionResult | null)?.usage;
      return u
        ? [
            {
              costUsd: u.costUsd ?? null,
              tokens: inputTokensOf(provider, u) + (u.outputTokens ?? 0),
              ms: u.durationMs ?? 0,
            },
          ]
        : [];
    });
  }
  async claimJob(owner: string, leaseMs: number) {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE "Job" SET status = 'running', attempts = attempts + 1, "leaseOwner" = ${owner},
        "leaseExpiresAt" = now() + (${leaseMs}::int * interval '1 millisecond'), "updatedAt" = now()
      WHERE id = (
        SELECT id FROM "Job"
        WHERE (status = 'queued' AND "runAfter" <= now()) OR (status = 'running' AND "leaseExpiresAt" < now())
        ORDER BY priority DESC, "createdAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING id`;
    const id = rows[0]?.id;
    return id ? toJob(await this.prisma.job.findUniqueOrThrow({ where: { id } })) : null;
  }
  async heartbeatJob(id: string, owner: string, leaseMs: number) {
    const res = await this.prisma.job.updateMany({
      where: { id, leaseOwner: owner, status: 'running' },
      data: { leaseExpiresAt: new Date(Date.now() + leaseMs) },
    });
    return res.count === 1;
  }
  async completeJob(id: string, owner: string, status: 'succeeded' | 'cancelled') {
    await this.prisma.job.updateMany({
      where: { id, leaseOwner: owner, status: 'running' },
      data: { status, leaseOwner: null, leaseExpiresAt: null },
    });
  }
  async releaseJob(id: string, owner: string, delayMs: number, note: string) {
    await this.prisma.job.updateMany({
      where: { id, leaseOwner: owner, status: 'running' },
      data: {
        status: 'queued',
        attempts: { decrement: 1 },
        lastError: note.slice(0, 4000),
        leaseOwner: null,
        leaseExpiresAt: null,
        runAfter: new Date(Date.now() + delayMs),
      },
    });
    const job = await this.prisma.job.findUnique({ where: { id } });
    if (!job) throw new FactoryError('NOT_FOUND', `job ${id}`);
    return toJob(job);
  }
  async hurryJobs(subject: { taskId: string } | { specificationId: string }) {
    await this.prisma.job.updateMany({
      where: { ...subject, status: 'queued' },
      data: { runAfter: new Date() },
    });
  }
  async failJob(id: string, owner: string, error: string, retryInMs: number | null) {
    const job = await this.prisma.job.findUnique({ where: { id } });
    if (!job) throw new FactoryError('NOT_FOUND', `job ${id}`);
    if (job.leaseOwner !== owner) return toJob(job);
    const dead = retryInMs === null || job.attempts >= job.maxAttempts;
    // Compare-and-set on the lease: if another worker reclaimed the job since the read above,
    // leave its lease and status alone.
    await this.prisma.job.updateMany({
      where: { id, leaseOwner: owner, status: 'running', attempts: job.attempts },
      data: {
        status: dead ? 'dead' : 'queued',
        lastError: error.slice(0, 4000),
        leaseOwner: null,
        leaseExpiresAt: null,
        runAfter: new Date(Date.now() + (retryInMs ?? 0)),
      },
    });
    return toJob(await this.prisma.job.findUniqueOrThrow({ where: { id } }));
  }
  async getJob(id: string) {
    const r = await this.prisma.job.findUnique({ where: { id } });
    return r ? toJob(r) : null;
  }
}
