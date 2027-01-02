import { inputTokensOf } from '@factory/domain';
import { createHash, randomUUID } from 'node:crypto';
import {
  FactoryError,
  type AcceptedFinding,
  type CauseLabel,
  type Pattern,
  type Promotion,
  type Proposal,
  type Deployment,
  type DeploymentState,
  type FactoryEvent,
  type Release,
  type ReleaseState,
  type PromptVersion,
  type SpecificationCheck,
  type OwnerDecision,
  type SpecificationEdit,
  type SpecificationStage,
  type SpecificationState,
  type TaskState,
  type Waiting,
  type ExecutionMode,
  type ProviderId,
} from '@factory/contracts';
import type {
  SpecificationVersion,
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
  SpecificationRecord,
  SpecificationStageRecord,
  ReviewRecord,
  SettingRecord,
  StepRecord,
  SubjectJob,
  TaskRecord,
} from './store.js';
import {
  OUTCOME_EVENTS,
  REPOSITORY_AUTHOR,
  reviewFact,
  seedAction,
  type OutcomeFacts,
} from '@factory/domain';
import {
  assertChangeable,
  editedRelease,
  editedSince,
  knowledgeContent,
  nextKeyAfter,
  nextSpecKeyAfter,
  sameContent,
} from './store.js';

const iso = () => new Date().toISOString();
const clone = <T>(v: T): T => structuredClone(v);

/** In-memory FactoryStore for unit tests and local experiments. Same semantics as the Prisma store. */
export class InMemoryFactoryStore implements FactoryStore {
  projects = new Map<string, ProjectRecord>();
  tasks = new Map<string, TaskRecord>();
  steps = new Map<string, StepRecord>();
  executions = new Map<string, ExecutionRecord>();
  knowledge = new Map<string, KnowledgeRecord>();
  knowledgeVersions: KnowledgeVersionRecord[] = [];
  gates: GateRecord[] = [];
  reviews: ReviewRecord[] = [];
  approvals = new Map<string, ApprovalRecord>();
  audit: FactoryEvent[] = [];
  prompts: PromptVersion[] = [];
  private accepted: AcceptedFinding[] = [];
  private readonly causeLabels: CauseLabel[] = [];
  private readonly releases = new Map<string, Release>();
  private readonly deployments = new Map<string, Deployment>();
  private readonly promptPins = new Map<string, PromptPins>();
  private readonly settings = new Map<string, SettingRecord>();
  private readonly priorities = new Map<string, number>();
  private readonly evaluationRuns = new Map<string, EvaluationRunRecord>();
  private readonly evaluationResults = new Map<string, EvaluationResultRecord>();
  jobs = new Map<string, JobRecord>();
  specifications = new Map<string, SpecificationRecord>();

  async createProject(p: Omit<ProjectRecord, 'createdAt' | 'archivedAt'>, audit: FactoryEvent) {
    if ([...this.projects.values()].some((x) => x.slug === p.slug))
      throw new FactoryError('VALIDATION_FAILED', `project slug ${p.slug} exists`);
    const rec = { ...clone(p), archivedAt: null, createdAt: iso() };
    await this.appendAudit(audit);
    this.projects.set(rec.id, rec);
    return clone(rec);
  }
  async getProject(id: string) {
    return clone(this.projects.get(id) ?? null);
  }
  async updateProject(id: string, patch: ProjectPatch) {
    const p = this.projects.get(id);
    if (!p) throw new FactoryError('NOT_FOUND', `project ${id}`);
    Object.assign(p, clone(patch));
    return clone(p);
  }
  async projectUsage(projectId: string) {
    const execs = [...this.executions.values()].filter((e) => e.projectId === projectId);
    return {
      costUsd: execs.reduce((s, e) => s + (e.result?.usage.costUsd ?? 0), 0),
      tokens: execs.reduce(
        (s, e) => s + (e.result?.usage.inputTokens ?? 0) + (e.result?.usage.outputTokens ?? 0),
        0,
      ),
      executions: execs.length,
    };
  }
  async listProjects() {
    return clone([...this.projects.values()]);
  }

  private readonly proposals = new Map<string, Proposal>();
  promotions: Promotion[] = [];
  async createProposal(proposal: Proposal, audit: FactoryEvent) {
    this.proposals.set(proposal.id, clone(proposal));
    this.audit.push(clone(audit));
  }
  async updateProposal(id: string, from: Proposal['state'], patch: Partial<Proposal>, audit: FactoryEvent) {
    const p = this.proposals.get(id);
    if (!p || p.state !== from) return false;
    Object.assign(p, clone(patch));
    this.audit.push(clone(audit));
    return true;
  }
  async listProposals() {
    return clone([...this.proposals.values()].reverse());
  }
  async promotePrompt(
    candidate: Omit<PromptVersion, 'version' | 'status' | 'createdAt'>,
    promotion: Omit<Promotion, 'version' | 'template' | 'checksum'>,
    audit: FactoryEvent,
    claim?: { proposalId: string; baseChecksum: string },
  ) {
    if (claim) {
      const proposal = this.proposals.get(claim.proposalId);
      const active = this.prompts.find((v) => v.template === candidate.template && v.status === 'active');
      if (proposal?.state !== 'approved' || active?.checksum !== claim.baseChecksum) return null;
      Object.assign(proposal, { state: 'promoted', updatedAt: promotion.promotedAt });
    }
    const mine = this.prompts.filter((p) => p.template === candidate.template);
    let version = mine.find((p) => p.checksum === candidate.checksum)?.version;
    if (version === undefined) {
      version = Math.max(0, ...mine.map((p) => p.version)) + 1;
      this.prompts.push({
        ...clone(candidate),
        version,
        status: 'candidate',
        createdAt: promotion.promotedAt,
      });
    }
    await this.activatePromptVersion(candidate.template, version);
    const done: Promotion = {
      ...promotion,
      template: candidate.template,
      version,
      checksum: candidate.checksum,
    };
    this.promotions.push(clone(done));
    this.audit.push(clone(audit));
    return done;
  }
  async listPromotions() {
    return clone(this.promotions);
  }

  private readonly patterns = new Map<string, Pattern>();
  async savePatterns(patterns: Pattern[], audit: FactoryEvent) {
    for (const p of patterns) {
      const old = [...this.patterns.values()].find(
        (x) => x.projectId === p.projectId && x.signature === p.signature,
      );
      const kept = old && {
        id: old.id,
        status: old.status,
        dismissedBy: old.dismissedBy,
        dismissReason: old.dismissReason,
        firstSeenAt: old.firstSeenAt,
      };
      this.patterns.set(kept?.id ?? p.id, clone({ ...p, ...kept }));
    }
    await this.appendAudit(audit);
  }
  async dismissPattern(id: string, by: string, reason: string, audit: FactoryEvent) {
    const p = this.patterns.get(id)!;
    this.patterns.set(id, { ...p, status: 'dismissed', dismissedBy: by, dismissReason: reason });
    await this.appendAudit(audit);
  }
  async listPatterns(filter: { projectId?: string } = {}) {
    return clone(
      [...this.patterns.values()].filter((p) => !filter.projectId || p.projectId === filter.projectId),
    );
  }
  async addCauseLabels(labels: CauseLabel[], audit: FactoryEvent) {
    this.causeLabels.push(...clone(labels));
    await this.appendAudit(audit);
  }
  async listCauseLabels(taskId: string) {
    return clone(this.causeLabels.filter((l) => l.taskId === taskId));
  }

  async outcomeFacts(filter: { projectId?: string } = {}): Promise<OutcomeFacts> {
    const tasks = [...this.tasks.values()].filter(
      (t) => !filter.projectId || t.projectId === filter.projectId,
    );
    const ids = new Set(tasks.map((t) => t.id));
    const audit = this.audit.filter((e) => e.taskId && ids.has(e.taskId));
    const started = new Map(
      audit.filter((e) => e.type === 'agent.execution.started').map((e) => [e.executionId, e.payload]),
    );
    const text = (v: unknown) => (typeof v === 'string' ? v : null);
    const types: ReadonlySet<string> = new Set(OUTCOME_EVENTS);
    return {
      tasks: tasks.map((t) => ({
        id: t.id,
        projectId: t.projectId,
        key: t.key,
        title: t.title,
        kind: t.kind,
        risk: t.risk,
        role: t.role,
        state: t.state,
        createdAt: t.createdAt,
        generated: t.generated !== null,
      })),
      executions: [...this.executions.values()]
        .filter((e) => e.taskId && ids.has(e.taskId))
        .map((e) => {
          const u = e.result?.usage;
          const tokens =
            u?.inputTokens === undefined && u?.outputTokens === undefined
              ? null
              : (u.inputTokens ?? 0) +
                (u.outputTokens ?? 0) +
                // Claude reports cached input apart; Codex counts it in its input.
                (e.provider === 'claude-code' ? (u.cachedInputTokens ?? 0) : 0);
          return {
            id: e.id,
            taskId: e.taskId!,
            provider: e.provider,
            version: e.providerVersion,
            mode: e.mode,
            runNumber: e.runNumber,
            cycle: e.cycle,
            status: e.status,
            errorCode: e.result?.error?.code ?? null,
            startedAt: e.startedAt,
            costUsd: u?.costUsd ?? null,
            tokens,
            model: text(started.get(e.id)?.model) ?? u?.model ?? null,
            effort: text(started.get(e.id)?.effort),
            prompts: (e.prompts ?? []).flatMap((p) =>
              p.version === null ? [] : [`${p.template}@${p.version}`],
            ),
          };
        }),
      reviews: this.reviews
        .filter((r) => ids.has(r.taskId))
        .map((r) =>
          reviewFact(
            {
              taskId: r.taskId,
              executionId: r.executionId,
              runNumber: r.runNumber,
              cycle: r.cycle,
              at: r.createdAt,
            },
            r.review.findings,
            r.verification,
          ),
        ),
      events: audit
        .filter((e) => types.has(e.type))
        .map((e) => ({
          taskId: e.taskId!,
          type: e.type,
          at: e.at,
          actor: e.actor,
          to: text(e.payload.to),
          newRun: typeof e.payload.newRun === 'number' ? e.payload.newRun : null,
          job: typeof e.payload.type === 'string' ? e.payload.type : null,
        })),
    };
  }

  async createTask(t: NewTask, initialAudit: FactoryEvent) {
    const rec: TaskRecord = {
      ...clone(t),
      specificationId: t.specificationId ?? null,
      requirementIds: clone(t.requirementIds ?? []),
      planRef: t.planRef ?? null,
      id: initialAudit.taskId ?? randomUUID(),
      state: 'DRAFT',
      runNumber: 1,
      reviewCycles: 0,
      branch: null,
      baselineSha: null,
      worktreePath: null,
      pullRequestUrl: null,
      pullRequestNumber: null,
      checks: [],
      generated: clone(t.generated ?? null),
      generatedFrom: clone(t.generatedFrom ?? null),
      workflow: clone(t.workflow ?? null),
      materials: clone(t.materials ?? []),
      operationalPlan: null,
      weakenedTests: [],
      acceptedTests: [],
      waiting: null,
      createdAt: iso(),
      updatedAt: iso(),
    };
    this.tasks.set(rec.id, rec);
    this.audit.push(clone({ ...initialAudit, taskId: rec.id }));
    return clone(rec);
  }
  async getTask(id: string) {
    return clone(this.tasks.get(id) ?? null);
  }
  async listTasks(filter: { projectId?: string; state?: TaskState } = {}) {
    return clone(
      [...this.tasks.values()].filter(
        (t) =>
          (!filter.projectId || t.projectId === filter.projectId) &&
          (!filter.state || t.state === filter.state),
      ),
    );
  }
  async nextTaskKey(projectId: string) {
    return nextKeyAfter([...this.tasks.values()].filter((t) => t.projectId === projectId).map((t) => t.key));
  }
  async transitionTask(
    id: string,
    from: TaskState,
    to: TaskState,
    audit: FactoryEvent,
    patch: Partial<TaskRecord> = {},
  ) {
    const t = this.tasks.get(id);
    if (!t) throw new FactoryError('NOT_FOUND', `task ${id}`);
    if (t.state !== from)
      throw new FactoryError('INVALID_TRANSITION', `task ${id} is ${t.state}, expected ${from}`);
    Object.assign(t, clone(patch), { state: to, updatedAt: iso() });
    this.audit.push(clone(audit));
    return clone(t);
  }
  async updateTask(
    id: string,
    patch: Partial<Omit<TaskRecord, 'id' | 'state'>>,
    expected?: { operationalPlan: string },
  ) {
    const t = this.tasks.get(id);
    if (!t) throw new FactoryError('NOT_FOUND', `task ${id}`);
    if (expected && t.operationalPlan?.id !== expected.operationalPlan)
      throw new FactoryError('INVALID_TRANSITION', 'the plan was changed after you read it: read it again');
    Object.assign(t, clone(patch), { updatedAt: iso() });
    return clone(t);
  }

  private stepKey = (taskId: string, run: number, name: string, cycle: number) =>
    `${taskId}|${run}|${name}|${cycle}`;
  async getStep(taskId: string, runNumber: number, name: string, cycle: number) {
    return clone(this.steps.get(this.stepKey(taskId, runNumber, name, cycle)) ?? null);
  }
  async completeStep(s: Omit<StepRecord, 'completedAt'>) {
    const key = this.stepKey(s.taskId, s.runNumber, s.name, s.cycle);
    const existing = this.steps.get(key);
    if (existing) return clone(existing);
    const rec = { ...clone(s), completedAt: iso() };
    this.steps.set(key, rec);
    return clone(rec);
  }

  async createKnowledge(k: NewKnowledge) {
    const rec: KnowledgeRecord = {
      expiresAt: null,
      reviewAt: null,
      skill: null,
      confirmedAt: null,
      ...clone(k),
      version: 1,
      id: randomUUID(),
      createdAt: iso(),
      updatedAt: iso(),
    };
    this.knowledge.set(rec.id, rec);
    this.keepVersion(rec, k.createdBy, null);
    return clone(rec);
  }
  private keepVersion(k: KnowledgeRecord, author: string, reason: string | null) {
    this.knowledgeVersions.push({
      entryId: k.id,
      version: k.version,
      content: clone(knowledgeContent(k)),
      checksum: createHash('sha256').update(k.body).digest('hex'),
      author,
      reason,
      createdAt: iso(),
    });
  }
  async listKnowledgeVersions(entryId: string) {
    return clone(this.knowledgeVersions.filter((v) => v.entryId === entryId));
  }
  async deleteKnowledge(id: string, audit: FactoryEvent) {
    const k = this.knowledge.get(id);
    if (!k) throw new FactoryError('NOT_FOUND', `knowledge ${id}`);
    assertChangeable(k);
    Object.assign(k, { body: '', skill: null, status: 'deleted', updatedAt: iso() });
    for (const v of this.knowledgeVersions) if (v.entryId === id) v.content = null;
    this.audit.push(clone(audit));
    return clone(k);
  }
  async getKnowledge(id: string) {
    return clone(this.knowledge.get(id) ?? null);
  }
  async listKnowledge(filter: {
    projectId: string;
    status?: KnowledgeRecord['status'];
    kind?: KnowledgeRecord['kind'];
  }) {
    return clone(
      [...this.knowledge.values()]
        .filter(
          (k) =>
            k.projectId === filter.projectId &&
            (!filter.status || k.status === filter.status) &&
            (!filter.kind || k.kind === filter.kind),
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    );
  }
  async updateKnowledge(
    id: string,
    patch: KnowledgePatch,
    by: { author: string; reason?: string | null; expected?: number },
  ) {
    const k = this.knowledge.get(id);
    if (!k) throw new FactoryError('NOT_FOUND', `knowledge ${id}`);
    assertChangeable(k, by.expected);
    const before = clone(k);
    Object.assign(k, clone(patch), { updatedAt: iso() });
    if (!sameContent(before, k)) {
      k.version++;
      this.keepVersion(k, by.author, by.reason ?? null);
    }
    return clone(k);
  }
  async createExecution(e: Omit<ExecutionRecord, 'finishedAt' | 'result' | 'status'>) {
    const rec: ExecutionRecord = { ...clone(e), status: 'running', finishedAt: null, result: null };
    this.executions.set(rec.id, rec);
    return clone(rec);
  }
  async finishExecution(id: string, result: ExecutionRecord['result'] & object) {
    const e = this.executions.get(id);
    if (!e) throw new FactoryError('NOT_FOUND', `execution ${id}`);
    Object.assign(e, { status: result.status, result: clone(result), finishedAt: iso() });
    return clone(e);
  }
  async getExecution(id: string) {
    return clone(this.executions.get(id) ?? null);
  }
  async listExecutions(taskId: string) {
    return clone([...this.executions.values()].filter((e) => e.taskId === taskId));
  }
  async listSpecificationExecutions(specificationId: string) {
    return clone([...this.executions.values()].filter((e) => e.specificationId === specificationId));
  }

  async createSpecification(s: NewSpecification, audit: FactoryEvent) {
    if ([...this.specifications.values()].some((x) => x.projectId === s.projectId && x.key === s.key))
      throw new FactoryError('VALIDATION_FAILED', `specification ${s.key} exists`);
    const rec: SpecificationRecord = {
      ...clone(s),
      designReview: s.designReview ?? 'auto',
      sources: clone(s.sources ?? []),
      intake: clone(s.intake ?? null),
      decisions: clone(s.decisions ?? []),
      state: 'DRAFTING',
      runNumber: 1,
      stages: {},
      edit: null,
      revision: 0,
      check: null,
      waiting: null,
      outcome: {},
      createdTaskIds: [],
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: iso(),
      updatedAt: iso(),
    };
    this.specifications.set(rec.id, rec);
    this.audit.push(clone(audit));
    return clone(rec);
  }
  async getSpecification(id: string) {
    return clone(this.specifications.get(id) ?? null);
  }
  async listSpecifications(filter: { projectId?: string; state?: SpecificationState } = {}) {
    return clone(
      [...this.specifications.values()]
        .filter(
          (x) =>
            (!filter.projectId || x.projectId === filter.projectId) &&
            (!filter.state || x.state === filter.state),
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    );
  }
  async nextSpecificationKey(projectId: string) {
    return nextSpecKeyAfter(
      [...this.specifications.values()].filter((x) => x.projectId === projectId).map((x) => x.key),
    );
  }
  async transitionSpecification(
    id: string,
    from: SpecificationState,
    to: SpecificationState,
    audit: FactoryEvent,
    patch: Partial<SpecificationRecord> = {},
    guard?: { runNumber: number; revision?: number },
  ) {
    const x = this.specifications.get(id);
    if (!x) throw new FactoryError('NOT_FOUND', `specification ${id}`);
    if (x.state !== from)
      throw new FactoryError('INVALID_TRANSITION', `specification ${x.key} is ${x.state}, expected ${from}`);
    if (guard && x.runNumber !== guard.runNumber)
      throw new FactoryError(
        'INVALID_TRANSITION',
        `specification ${x.key} is in run ${x.runNumber}, not run ${guard.runNumber}`,
      );
    if (guard?.revision !== undefined && x.revision !== guard.revision)
      throw new FactoryError('INVALID_TRANSITION', editedSince(x.key, x.revision, guard.revision));
    Object.assign(x, clone(patch), { state: to, waiting: null, updatedAt: iso() });
    this.audit.push(clone(audit));
    return clone(x);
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
    const x = this.specifications.get(id);
    if (!x || x.state !== 'REVIEW_PENDING' || x.runNumber !== runNumber || x.revision !== check.revision)
      return null;
    x.check = clone(check);
    x.updatedAt = iso();
    return clone(x);
  }
  async setSpecificationWaiting(seen: SpecificationVersion, waiting: Waiting | null) {
    const x = this.specifications.get(seen.id);
    if (!x || x.state !== seen.state || x.runNumber !== seen.runNumber || x.revision !== seen.revision)
      return null;
    Object.assign(x, { waiting: clone(waiting), updatedAt: iso() });
    return clone(x);
  }
  async saveSpecificationStage(
    id: string,
    runNumber: number,
    stage: SpecificationStage,
    record: SpecificationStageRecord,
  ) {
    const x = this.specifications.get(id);
    if (!x || x.state !== 'DRAFTING' || x.runNumber !== runNumber) return null;
    x.stages = { ...x.stages, [stage]: clone(record) };
    x.updatedAt = iso();
    return clone(x);
  }

  async saveGateResults(taskId: string, runNumber: number, cycle: number, results: GateRecord['result'][]) {
    const recs = results.map((result) => ({
      id: randomUUID(),
      taskId,
      runNumber,
      cycle,
      result: clone(result),
      createdAt: iso(),
    }));
    this.gates.push(...recs);
    return clone(recs);
  }
  async listGateResults(taskId: string) {
    return clone(this.gates.filter((g) => g.taskId === taskId));
  }

  async saveReview(r: Omit<ReviewRecord, 'id' | 'createdAt'>) {
    const rec = { ...clone(r), id: randomUUID(), createdAt: iso() };
    this.reviews.push(rec);
    return clone(rec);
  }
  async listReviews(taskId: string) {
    return clone(this.reviews.filter((r) => r.taskId === taskId));
  }

  async createApproval(
    a: Omit<ApprovalRecord, 'id' | 'createdAt' | 'status' | 'decidedBy' | 'decidedAt' | 'decisionNote'>,
  ) {
    const rec: ApprovalRecord = {
      ...clone(a),
      id: randomUUID(),
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: iso(),
    };
    this.approvals.set(rec.id, rec);
    return clone(rec);
  }
  async getApproval(id: string) {
    return clone(this.approvals.get(id) ?? null);
  }
  async listApprovals(filter: { status?: ApprovalRecord['status']; taskId?: string } = {}) {
    return clone(
      [...this.approvals.values()].filter(
        (a) =>
          (!filter.status || a.status === filter.status) && (!filter.taskId || a.taskId === filter.taskId),
      ),
    );
  }
  async decideApproval(
    id: string,
    status: 'approved' | 'rejected' | 'expired',
    by: string,
    note: string | null,
    effects: ApprovalEffects = {},
  ) {
    const a = this.approvals.get(id);
    if (!a) throw new FactoryError('NOT_FOUND', `approval ${id}`);
    if (a.status !== 'pending')
      throw new FactoryError('VALIDATION_FAILED', `approval ${id} already ${a.status}`);
    // All or nothing: check every compare-and-set (walking the chain) before changing anything.
    const states = new Map<string, TaskState>();
    for (const t of effects.transitions ?? []) {
      const cur = states.get(t.taskId) ?? this.tasks.get(t.taskId)?.state;
      if (cur !== t.from)
        throw new FactoryError(
          'INVALID_TRANSITION',
          `task ${t.taskId} is not ${t.from}; approval decision rolled back`,
        );
      states.set(t.taskId, t.to);
    }
    Object.assign(a, { status, decidedBy: by, decidedAt: iso(), decisionNote: note });
    for (const t of effects.transitions ?? []) {
      Object.assign(this.tasks.get(t.taskId)!, { state: t.to, updatedAt: iso() });
      this.audit.push(clone(t.audit));
    }
    for (const e of effects.events ?? []) this.audit.push(clone(e));
    return clone(a);
  }

  async getSetting(key: string) {
    const s = this.settings.get(key);
    return s ? clone(s) : null;
  }
  async saveSetting(
    key: string,
    value: unknown,
    expectedVersion: number,
    actor: string,
    audit: FactoryEvent,
  ) {
    const current = this.settings.get(key)?.version ?? 0;
    if (current !== expectedVersion)
      throw new FactoryError(
        'INVALID_TRANSITION',
        `setting ${key} changed since it was read (version ${current}, expected ${expectedVersion})`,
        { current, expected: expectedVersion },
      );
    const record: SettingRecord = {
      key,
      value: clone(value),
      version: current + 1,
      updatedAt: iso(),
      updatedBy: actor,
    };
    this.settings.set(key, record);
    this.audit.push(clone(audit));
    return clone(record);
  }

  async acceptFinding(a: AcceptedFinding, audit: FactoryEvent) {
    const { projectId } = a.accepted;
    this.accepted = this.accepted.filter(
      (x) => x.accepted.projectId !== projectId || x.fingerprint !== a.fingerprint,
    );
    this.accepted.push(clone(a));
    this.audit.push(clone(audit));
  }
  async withdrawAcceptedFinding(projectId: string, id: string, audit: FactoryEvent) {
    const left = this.accepted.filter((x) => x.accepted.projectId !== projectId || x.accepted.id !== id);
    if (left.length === this.accepted.length) return false;
    this.accepted = left;
    this.audit.push(clone(audit));
    return true;
  }
  async listAcceptedFindings(projectId: string) {
    return clone(this.accepted.filter((x) => x.accepted.projectId === projectId));
  }

  async appendAudit(e: FactoryEvent) {
    this.audit.push(clone(e));
  }
  async createRelease(r: Release, audit: FactoryEvent, job?: SubjectJob) {
    if (job) await this.enqueueJob(job);
    this.releases.set(r.id, clone(r));
    this.audit.push(clone(audit));
    return clone(r);
  }
  async getRelease(id: string) {
    return clone(this.releases.get(id) ?? null);
  }
  async listReleases(projectId: string) {
    return clone([...this.releases.values()].filter((r) => r.projectId === projectId));
  }
  async transitionRelease(
    id: string,
    from: ReleaseState,
    patch: Partial<Release>,
    audit: FactoryEvent,
    seen?: string,
  ) {
    const r = this.releases.get(id);
    if (!r) throw new FactoryError('NOT_FOUND', `release ${id}`);
    if (r.state !== from)
      throw new FactoryError('INVALID_TRANSITION', `release ${r.version} is ${r.state}, expected ${from}`);
    if (seen !== undefined && r.updatedAt !== seen)
      throw new FactoryError('INVALID_TRANSITION', editedRelease(r.version));
    Object.assign(r, clone(patch), { updatedAt: iso() });
    this.audit.push(clone(audit));
    return clone(r);
  }
  async createDeployment(d: Deployment, audit: FactoryEvent) {
    this.deployments.set(d.id, clone(d));
    this.audit.push(clone(audit));
    return clone(d);
  }
  async getDeployment(id: string) {
    return clone(this.deployments.get(id) ?? null);
  }
  async listDeployments(projectId: string) {
    return clone([...this.deployments.values()].filter((d) => d.projectId === projectId));
  }
  async transitionDeployment(
    id: string,
    from: DeploymentState,
    patch: Partial<Deployment>,
    audit: FactoryEvent,
    job?: SubjectJob,
  ) {
    const d = this.deployments.get(id);
    if (!d) throw new FactoryError('NOT_FOUND', `deployment ${id}`);
    const busy =
      patch.state === 'DEPLOYING' &&
      [...this.deployments.values()].some(
        (x) => x.projectId === d.projectId && x.environment === d.environment && x.state === 'DEPLOYING',
      );
    if (d.state !== from || busy)
      throw new FactoryError(
        'INVALID_TRANSITION',
        busy
          ? `another deployment to ${d.environment} is running`
          : `this deployment is ${d.state}, expected ${from}`,
      );
    Object.assign(d, clone(patch), { updatedAt: iso() });
    this.audit.push(clone(audit));
    if (job) await this.enqueueJob(job);
    return clone(d);
  }

  async listPromptVersions() {
    return clone(
      [...this.prompts].sort((a, b) => a.template.localeCompare(b.template) || a.version - b.version),
    );
  }
  async seedPrompts(templates: PromptSeed[]) {
    for (const t of templates) {
      const action = seedAction(
        t.checksum,
        this.prompts.filter((p) => p.template === t.id),
      );
      if (action.kind === 'none') continue;
      if (action.kind === 'insert') {
        this.prompts.push({
          template: t.id,
          version: action.version,
          description: t.description,
          variables: [...t.variables],
          content: t.content,
          checksum: t.checksum,
          author: REPOSITORY_AUTHOR,
          status: 'candidate',
          createdAt: iso(),
        });
        if (action.status === 'candidate') continue;
      }
      await this.activatePromptVersion(t.id, action.version);
    }
  }
  async activatePromptVersion(template: string, version: number) {
    const next = this.prompts.find((p) => p.template === template && p.version === version);
    if (!next) throw new FactoryError('NOT_FOUND', `prompt ${template} v${version}`);
    for (const p of this.prompts) if (p.template === template && p.status === 'active') p.status = 'retired';
    next.status = 'active';
  }
  async pinPrompts(ownerId: string, runNumber: number, pins: PromptPins) {
    const key = `${ownerId}:${runNumber}`;
    if (!this.promptPins.has(key)) this.promptPins.set(key, clone(pins));
    return clone(this.promptPins.get(key)!);
  }

  async listAudit(filter: { taskId?: string; projectId?: string; limit?: number }) {
    const all = this.audit.filter(
      (e) =>
        (!filter.taskId || e.taskId === filter.taskId) &&
        (!filter.projectId || e.projectId === filter.projectId),
    );
    return clone(all.slice(-(filter.limit ?? 500)));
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
    const existing = [...this.jobs.values()].find((x) => x.idempotencyKey === j.idempotencyKey);
    if (existing) return clone(existing);
    const rec: JobRecord = {
      id: randomUUID(),
      type: j.type,
      taskId: j.taskId ?? null,
      specificationId: j.specificationId ?? null,
      subjectId: j.subjectId ?? null,
      status: 'queued',
      attempts: 0,
      maxAttempts: j.maxAttempts ?? 3,
      runAfter: iso(),
      leaseOwner: null,
      leaseExpiresAt: null,
      idempotencyKey: j.idempotencyKey,
      lastError: null,
      createdAt: iso(),
      updatedAt: iso(),
    };
    this.jobs.set(rec.id, rec);
    this.priorities.set(rec.id, j.priority ?? 0);
    return clone(rec);
  }
  async createEvaluationRun(
    run: EvaluationRunRecord,
    results: EvaluationResultRecord[],
    audit: FactoryEvent,
    job: Parameters<FactoryStore['createEvaluationRun']>[3],
  ) {
    // Directly, not through the instance: the run and its job are one write.
    await InMemoryFactoryStore.prototype.enqueueJob.call(this, job);
    this.evaluationRuns.set(run.id, clone(run));
    for (const r of results) this.evaluationResults.set(r.id, clone(r));
    this.audit.push(clone(audit));
    return clone(run);
  }
  async getEvaluationRun(id: string) {
    return clone(this.evaluationRuns.get(id) ?? null);
  }
  async listEvaluationRuns() {
    return clone([...this.evaluationRuns.values()].reverse());
  }
  async updateEvaluationRun(
    id: string,
    from: readonly EvaluationRunRecord['status'][],
    patch: Partial<EvaluationRunRecord>,
    audit?: FactoryEvent,
  ) {
    const r = this.evaluationRuns.get(id);
    if (!r || !from.includes(r.status)) return null;
    Object.assign(r, clone(patch), { updatedAt: iso() });
    if (audit) this.audit.push(clone(audit));
    return clone(r);
  }
  async listEvaluationResults(runId: string) {
    return clone(
      [...this.evaluationResults.values()]
        .filter((r) => r.runId === runId)
        .sort((a, b) => a.position - b.position),
    );
  }
  async updateEvaluationResult(id: string, patch: Partial<EvaluationResultRecord>) {
    const r = this.evaluationResults.get(id);
    if (!r) throw new FactoryError('NOT_FOUND', `evaluation result ${id}`);
    Object.assign(r, clone(patch));
  }
  async pastUsage(provider: ProviderId, mode: ExecutionMode, limit: number) {
    return [...this.executions.values()]
      .filter((e) => e.provider === provider && e.mode === mode && e.status === 'succeeded')
      .reverse()
      .slice(0, limit)
      .map((e) => ({
        costUsd: e.result?.usage.costUsd ?? null,
        tokens: inputTokensOf(e.provider, e.result!.usage) + (e.result!.usage.outputTokens ?? 0),
        ms: e.result?.usage.durationMs ?? 0,
      }));
  }
  async claimJob(owner: string, leaseMs: number) {
    const now = Date.now();
    const due = [...this.jobs.values()]
      .filter(
        (j) =>
          (j.status === 'queued' && Date.parse(j.runAfter) <= now) ||
          (j.status === 'running' && j.leaseExpiresAt && Date.parse(j.leaseExpiresAt) < now),
      )
      .sort(
        (a, b) =>
          (this.priorities.get(b.id) ?? 0) - (this.priorities.get(a.id) ?? 0) ||
          a.createdAt.localeCompare(b.createdAt),
      )[0];
    if (!due) return null;
    Object.assign(due, {
      status: 'running',
      attempts: due.attempts + 1,
      leaseOwner: owner,
      leaseExpiresAt: new Date(now + leaseMs).toISOString(),
      updatedAt: iso(),
    });
    return clone(due);
  }
  async heartbeatJob(id: string, owner: string, leaseMs: number) {
    const j = this.jobs.get(id);
    if (!j || j.leaseOwner !== owner || j.status !== 'running') return false;
    j.leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
    return true;
  }
  async completeJob(id: string, owner: string, status: 'succeeded' | 'cancelled') {
    const j = this.jobs.get(id);
    if (j && j.leaseOwner === owner && j.status === 'running')
      Object.assign(j, { status, leaseOwner: null, leaseExpiresAt: null, updatedAt: iso() });
  }
  async releaseJob(id: string, owner: string, delayMs: number, note: string) {
    const j = this.jobs.get(id);
    if (!j) throw new FactoryError('NOT_FOUND', `job ${id}`);
    if (j.leaseOwner !== owner) return clone(j);
    Object.assign(j, {
      status: 'queued',
      attempts: Math.max(0, j.attempts - 1),
      lastError: note,
      leaseOwner: null,
      leaseExpiresAt: null,
      runAfter: new Date(Date.now() + delayMs).toISOString(),
      updatedAt: iso(),
    });
    return clone(j);
  }
  async hurryJobs(subject: { taskId: string } | { specificationId: string }) {
    for (const j of this.jobs.values())
      if (
        j.status === 'queued' &&
        ('taskId' in subject ? j.taskId === subject.taskId : j.specificationId === subject.specificationId)
      )
        j.runAfter = iso();
  }
  async failJob(id: string, owner: string, error: string, retryInMs: number | null) {
    const j = this.jobs.get(id);
    if (!j) throw new FactoryError('NOT_FOUND', `job ${id}`);
    if (j.leaseOwner !== owner || j.status !== 'running') return clone(j);
    const dead = retryInMs === null || j.attempts >= j.maxAttempts;
    Object.assign(j, {
      status: dead ? 'dead' : 'queued',
      lastError: error,
      leaseOwner: null,
      leaseExpiresAt: null,
      runAfter: new Date(Date.now() + (retryInMs ?? 0)).toISOString(),
      updatedAt: iso(),
    });
    return clone(j);
  }
  async getJob(id: string) {
    return clone(this.jobs.get(id) ?? null);
  }
}
