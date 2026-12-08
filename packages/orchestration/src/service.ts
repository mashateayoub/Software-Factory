import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import {
  ExecutionModeSchema,
  FactoryError,
  KnowledgeCreateSchema,
  KnowledgeKindSchema,
  KnowledgeStatusSchema,
  KnowledgeUpdateSchema,
  ProjectCreateSchema,
  ProjectUpdateSchema,
  TaskCreateSchema,
  TaskGraphCreateSchema,
  type ProviderCapabilities,
  type ProviderHealth,
  type TaskState,
} from '@factory/contracts';
import { classifyRisk, topologicalOrder, transition } from '@factory/domain';
import { git } from '@factory/workspace-manager';
import { makeEvent, type EventBus } from './events.js';
import type { ProviderRegistry } from './providers.js';
import type { Orchestrator } from './run-task.js';
import { enqueueTaskRun } from './scheduling.js';
import { assembleContext } from './context.js';
import type { ApprovalRecord, FactoryStore, ProjectRecord, TaskRecord } from './store.js';

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'project';

const RETRYABLE_STATES: TaskState[] = [
  'FAILED',
  'BLOCKED',
  'TIMED_OUT',
  'BUDGET_EXHAUSTED',
  'POLICY_VIOLATION',
  'PAUSED',
  'MERGE_CONFLICT',
];

/**
 * Application service used by both the API and the CLI (through the API). All business rules
 * live here or below; transports stay thin.
 */
export class FactoryService {
  constructor(
    private readonly store: FactoryStore,
    private readonly orchestrator: Orchestrator,
    private readonly providers: ProviderRegistry,
    private readonly bus: EventBus,
  ) {}

  private async publishAudit(e: ReturnType<typeof makeEvent>) {
    await this.store.appendAudit(e);
    this.bus.publish(e);
  }

  async createProject(input: unknown, actor: string): Promise<ProjectRecord> {
    const p = ProjectCreateSchema.parse(input);
    if (!isAbsolute(p.repositoryPath))
      throw new FactoryError('VALIDATION_FAILED', 'repositoryPath must be absolute');
    const repo = resolve(p.repositoryPath);
    if (
      !(await stat(repo).then(
        (s) => s.isDirectory(),
        () => false,
      ))
    )
      throw new FactoryError('VALIDATION_FAILED', `${repo} is not a directory`);
    const top = (await git(repo, ['rev-parse', '--show-toplevel'], { allowFailure: true })).stdout.trim();
    if (!top) throw new FactoryError('VALIDATION_FAILED', `${repo} is not a git repository`);
    await git(repo, ['rev-parse', '--verify', `${p.defaultBranch}^{commit}`]);
    if (p.integration.mode === 'pull-request') {
      const url = await git(top, ['remote', 'get-url', p.integration.remote], { allowFailure: true });
      if (url.exitCode !== 0)
        throw new FactoryError(
          'VALIDATION_FAILED',
          `pull-request integration needs a git remote named ${p.integration.remote}`,
        );
    }
    const existing = await this.store.listProjects();
    let slug = slugify(p.name);
    if (existing.some((x) => x.slug === slug)) slug = `${slug}-${randomUUID().slice(0, 6)}`;
    const project = await this.store.createProject({
      slug,
      name: p.name,
      description: p.description,
      repositoryPath: top,
      defaultBranch: p.defaultBranch,
      gates: p.gates,
      integration: p.integration,
      scheduling: p.scheduling,
      budget: p.budget,
      sandbox: p.sandbox,
    });
    await this.publishAudit(
      makeEvent('project.created', { projectId: project.id, correlationId: randomUUID() }, actor, {
        name: project.name,
        slug,
        repositoryPath: top,
      }),
    );
    return project;
  }

  /** Change scheduling or budget. Turning auto-run on starts the project's READY tasks. */
  async updateProject(id: string, input: unknown, actor: string): Promise<ProjectRecord> {
    const patch = ProjectUpdateSchema.parse(input);
    const before = await this.getProject(id);
    const project = await this.store.updateProject(id, patch);
    await this.publishAudit(
      makeEvent('project.updated', { projectId: id, correlationId: randomUUID() }, actor, { ...patch }),
    );
    if (project.scheduling.autoRun && !before.scheduling.autoRun)
      for (const t of await this.store.listTasks({ projectId: id, state: 'READY' }))
        await enqueueTaskRun(this.store, this.bus, t, 'scheduler', 'auto-run enabled');
    return project;
  }

  /** Reported provider usage of a project against its budget. */
  async projectUsage(id: string) {
    const project = await this.getProject(id);
    return { budget: project.budget, usage: await this.store.projectUsage(id) };
  }

  /**
   * Create several tasks with dependencies between them (refs local to the request, or ids of
   * existing tasks). Everything is validated, including cycles, before any task is created.
   */
  async createTaskGraph(projectId: string, input: unknown, actor: string) {
    const graph = TaskGraphCreateSchema.parse(input);
    const project = await this.getProject(projectId);
    const refs = new Set(graph.tasks.map((t) => t.ref));
    const external = [...new Set(graph.tasks.flatMap((t) => t.dependsOn.filter((d) => !refs.has(d))))];
    for (const id of external) {
      const t = await this.store.getTask(id);
      if (!t || t.projectId !== project.id)
        throw new FactoryError(
          'VALIDATION_FAILED',
          `dependency ${id} is neither a ref in the graph nor a task of the project`,
        );
    }
    const order = topologicalOrder(
      graph.tasks.map((t) => ({ ref: t.ref, dependsOn: t.dependsOn.filter((d) => refs.has(d)) })),
    );
    for (const t of graph.tasks) TaskCreateSchema.parse({ ...t, projectId, dependsOn: [] }); // fail before creating
    const byRef = new Map(graph.tasks.map((t) => [t.ref, t]));
    const created = new Map<string, TaskRecord>();
    for (const ref of order) {
      const { ref: _ref, dependsOn, ...spec } = byRef.get(ref)!;
      void _ref;
      created.set(
        ref,
        await this.createTask(
          { ...spec, projectId, dependsOn: dependsOn.map((d) => created.get(d)?.id ?? d) },
          actor,
        ),
      );
    }
    await this.publishAudit(
      makeEvent('task_graph.created', { projectId, correlationId: randomUUID() }, actor, {
        tasks: order.map((ref) => ({ ref, key: created.get(ref)!.key, id: created.get(ref)!.id })),
      }),
    );
    // Return the latest state: earlier tasks may already have been picked up by auto-run.
    return Promise.all(order.map(async (ref) => ({ ref, task: await this.getTask(created.get(ref)!.id) })));
  }

  listProjects() {
    return this.store.listProjects();
  }

  async getProject(id: string) {
    const p = await this.store.getProject(id);
    if (!p) throw new FactoryError('NOT_FOUND', `project ${id} not found`);
    return p;
  }

  /** Create a task, classify its risk, validate the specification (Gate A) and move it to READY or BLOCKED. */
  async createTask(input: unknown, actor: string): Promise<TaskRecord> {
    const t = TaskCreateSchema.parse(input);
    const project = await this.getProject(t.projectId);
    const deps = await Promise.all(t.dependsOn.map((id) => this.store.getTask(id)));
    deps.forEach((d, i) => {
      if (!d || d.projectId !== project.id)
        throw new FactoryError('VALIDATION_FAILED', `dependency ${t.dependsOn[i]} not found in project`);
    });
    const risk = classifyRisk(t);
    const key = t.key ?? (await this.store.nextTaskKey(project.id));
    const taskId = randomUUID();
    const correlationId = randomUUID();
    const created = await this.store.createTask(
      {
        projectId: project.id,
        key,
        kind: t.kind,
        title: t.title,
        objective: t.objective,
        description: t.description,
        acceptanceCriteria: t.acceptanceCriteria,
        allowedPaths: t.allowedPaths,
        requiredTests: t.requiredTests,
        role: t.role,
        risk: risk.level,
        riskReasons: risk.reasons,
        implementerProvider: t.implementerProvider ?? null,
        reviewerProvider: t.reviewerProvider ?? null,
        dependsOn: t.dependsOn,
        planning: t.planning,
      },
      makeEvent('task.created', { projectId: project.id, taskId, correlationId }, actor, {
        key,
        title: t.title,
        risk: risk.level,
        riskReasons: risk.reasons,
      }),
    );
    let task = created;
    const move = async (to: TaskState, reason: string, evidence: Record<string, unknown> = {}) => {
      transition(task.state, to, reason, evidence);
      const e = makeEvent(
        'task.transitioned',
        { projectId: project.id, taskId: task.id, correlationId },
        actor,
        { from: task.state, to, reason, evidence },
      );
      task = await this.store.transitionTask(task.id, task.state, to, e);
      this.bus.publish(e);
    };
    // Gate A (specification quality) — schema already guarantees criteria and scope exist.
    await move('SPECIFIED', 'Gate A: objective, acceptance criteria and file scope present', {
      acceptanceCriteria: t.acceptanceCriteria.length,
    });
    await move('PLANNED', 'single-task plan with explicit dependencies', { dependsOn: t.dependsOn });
    const unmet = deps.filter((d) => d && d.state !== 'COMPLETED').map((d) => d!.key);
    if (unmet.length) await move('BLOCKED', `waiting for dependencies: ${unmet.join(', ')}`, { unmet });
    else {
      await move('READY', 'all dependencies satisfied');
      if (project.scheduling.autoRun)
        await enqueueTaskRun(this.store, this.bus, task, 'scheduler', 'auto-run');
    }
    return task;
  }

  async getTask(id: string) {
    const t = await this.store.getTask(id);
    if (!t) throw new FactoryError('NOT_FOUND', `task ${id} not found`);
    return t;
  }

  listTasks(filter: { projectId?: string; state?: TaskState } = {}) {
    return this.store.listTasks(filter);
  }

  /**
   * The task's change: its branch against the baseline it was built on. Read from git, so it stays
   * available after the worktree is removed (the branch is kept).
   */
  async taskDiff(id: string) {
    const task = await this.getTask(id);
    const project = await this.getProject(task.projectId);
    if (!task.branch || !task.baselineSha)
      return { branch: task.branch, baseSha: task.baselineSha, headSha: null, patch: '', files: [] };
    const repo = project.repositoryPath;
    const head = (
      await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${task.branch}`], {
        allowFailure: true,
      })
    ).stdout.trim();
    if (!head) return { branch: task.branch, baseSha: task.baselineSha, headSha: null, patch: '', files: [] };
    const range = `${task.baselineSha}..${head}`;
    const [patch, numstat] = await Promise.all([
      git(repo, ['diff', '--no-color', '--no-renames', range]),
      git(repo, ['diff', '--numstat', '--no-renames', range]),
    ]);
    const files = numstat.stdout
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [added, removed, ...path] = l.split('\t');
        return { path: path.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0 };
      });
    return {
      branch: task.branch,
      baseSha: task.baselineSha,
      headSha: head,
      patch: patch.stdout.slice(0, 2_000_000),
      files,
    };
  }

  async taskDetail(id: string) {
    const task = await this.getTask(id);
    const [executions, gates, reviews, approvals, audit] = await Promise.all([
      this.store.listExecutions(id),
      this.store.listGateResults(id),
      this.store.listReviews(id),
      this.store.listApprovals({ taskId: id }),
      this.store.listAudit({ taskId: id, limit: 500 }),
    ]);
    return { task, executions, gates, reviews, approvals, audit, running: this.orchestrator.isRunning(id) };
  }

  /** Enqueue a durable run (idempotent per task run). */
  async enqueueRun(taskId: string, actor: string) {
    const task = await this.getTask(taskId);
    if (
      task.state !== 'READY' &&
      !['ASSIGNED', 'EXECUTING', 'VALIDATING', 'REVIEWING', 'REWORK_REQUIRED'].includes(task.state)
    )
      throw new FactoryError(
        'INVALID_TRANSITION',
        `task ${task.key} is ${task.state}; only READY (or interrupted) tasks can run`,
      );
    const job = await this.store.enqueueJob({
      type: 'run_task',
      taskId,
      idempotencyKey: `${taskId}:run${task.runNumber}`,
    });
    await this.publishAudit(
      makeEvent('job.enqueued', { projectId: task.projectId, taskId, correlationId: job.id }, actor, {
        jobId: job.id,
      }),
    );
    return job;
  }

  /** Run synchronously in this process (used by tests and `--wait`). */
  async runNow(taskId: string) {
    return this.orchestrator.runTask(taskId);
  }

  cancelTask(taskId: string, actor: string) {
    return this.orchestrator.cancel(taskId, actor);
  }

  /** Start a new run of a failed/blocked task: new checkpoints, repair counter reset, same branch. */
  async retryTask(taskId: string, actor: string, reason = 'retry requested') {
    const task = await this.getTask(taskId);
    if (!RETRYABLE_STATES.includes(task.state))
      throw new FactoryError('INVALID_TRANSITION', `task in ${task.state} cannot be retried`);
    // Never make a task runnable ahead of its prerequisites.
    const unmet = await this.orchestrator.unmetDependencies(task);
    if (unmet.length)
      throw new FactoryError(
        'INVALID_TRANSITION',
        `${task.key} is waiting for dependencies: ${unmet.join(', ')}`,
        { unmet },
      );
    transition(task.state, 'READY', reason);
    // After a merge conflict the next run starts over from the current target on a fresh branch.
    const archived =
      task.state === 'MERGE_CONFLICT' ? await this.orchestrator.archiveConflictingBranch(task) : null;
    const e = makeEvent(
      'task.transitioned',
      { projectId: task.projectId, taskId, correlationId: randomUUID() },
      actor,
      { from: task.state, to: 'READY', reason, newRun: task.runNumber + 1, ...(archived ?? {}) },
    );
    const updated = await this.store.transitionTask(taskId, task.state, 'READY', e, {
      runNumber: task.runNumber + 1,
      reviewCycles: 0,
      // A new run publishes its own pull request; never sync a previous run's (e.g. closed) PR.
      pullRequestUrl: null,
      pullRequestNumber: null,
      ...(archived ? { branch: null, baselineSha: null, worktreePath: null } : {}),
    });
    this.bus.publish(e);
    return updated;
  }

  /** Enqueue a durable merge of an APPROVED task (or resume an interrupted MERGING one). */
  async enqueueMerge(taskId: string, actor: string) {
    const task = await this.getTask(taskId);
    if (task.state !== 'APPROVED' && task.state !== 'MERGING')
      throw new FactoryError(
        'INVALID_TRANSITION',
        `task ${task.key} is ${task.state}; only APPROVED tasks can be merged`,
      );
    // A fresh key per request: a merge refused earlier (e.g. dirty checkout) can be requested again;
    // concurrent merges are prevented by the compare-and-set on APPROVED → MERGING.
    const job = await this.store.enqueueJob({
      type: 'merge_task',
      taskId,
      idempotencyKey: `${taskId}:merge:${randomUUID()}`,
    });
    await this.publishAudit(
      makeEvent('job.enqueued', { projectId: task.projectId, taskId, correlationId: job.id }, actor, {
        jobId: job.id,
        type: 'merge_task',
      }),
    );
    return job;
  }

  /**
   * Check every task waiting on an open pull request and advance the ones merged or closed on the host.
   * Returns the tasks whose state changed. Errors are per task and never abort the sweep.
   */
  async syncPullRequests(actor = 'pr-sync') {
    const waiting = (await this.store.listTasks({ state: 'MERGING' })).filter((t) => t.pullRequestNumber);
    const changed: TaskRecord[] = [];
    for (const t of waiting) {
      try {
        const after = await this.orchestrator.mergeTask(t.id, { actor });
        if (after.state !== t.state) changed.push(after);
      } catch (e) {
        await this.publishAudit(
          makeEvent(
            'job.failed',
            { projectId: t.projectId, taskId: t.id, correlationId: randomUUID() },
            actor,
            {
              type: 'pull_request_sync',
              error: (e as Error).message,
            },
          ),
        );
      }
    }
    return changed;
  }

  /** Merge synchronously in this process (used by tests and `--wait`). */
  mergeNow(taskId: string, actor: string) {
    return this.orchestrator.mergeTask(taskId, { actor });
  }

  // ---------- knowledge (M6) ----------

  listKnowledge(projectId: string, filter: { status?: string; kind?: string } = {}) {
    return this.store.listKnowledge({
      projectId,
      ...(filter.status ? { status: KnowledgeStatusSchema.parse(filter.status) } : {}),
      ...(filter.kind ? { kind: KnowledgeKindSchema.parse(filter.kind) } : {}),
    });
  }

  /** Human-written knowledge is active immediately. */
  async createKnowledge(projectId: string, input: unknown, actor: string) {
    const k = KnowledgeCreateSchema.parse(input);
    await this.getProject(projectId);
    const entry = await this.store.createKnowledge({
      projectId,
      ...k,
      status: 'active',
      source: 'human',
      provenance: {},
      createdBy: actor,
    });
    await this.publishAudit(
      makeEvent('knowledge.created', { projectId, correlationId: randomUUID() }, actor, {
        knowledgeId: entry.id,
        kind: entry.kind,
        title: entry.title,
      }),
    );
    return entry;
  }

  /** Edit, approve (proposed → active) or archive an entry; every change is audited with its actor. */
  async updateKnowledge(id: string, input: unknown, actor: string) {
    const patch = KnowledgeUpdateSchema.parse(input);
    const before = await this.store.getKnowledge(id);
    if (!before) throw new FactoryError('NOT_FOUND', `knowledge ${id} not found`);
    const entry = await this.store.updateKnowledge(id, patch);
    await this.publishAudit(
      makeEvent('knowledge.updated', { projectId: entry.projectId, correlationId: randomUUID() }, actor, {
        knowledgeId: id,
        title: entry.title,
        ...(patch.status && patch.status !== before.status
          ? { status: { from: before.status, to: patch.status } }
          : {}),
        fields: Object.keys(patch),
      }),
    );
    return entry;
  }

  /** What an execution of this task would be given right now (default: implementation). */
  async contextPreview(taskId: string, mode = 'implement') {
    const task = await this.getTask(taskId);
    const project = await this.getProject(task.projectId);
    const m = ExecutionModeSchema.parse(mode);
    const role =
      m === 'review'
        ? 'independent-reviewer'
        : m === 'plan'
          ? 'technical-lead'
          : m === 'verify'
            ? 'qa-engineer'
            : task.role;
    return assembleContext(this.store, project, task, m, role);
  }

  listApprovals(filter: { status?: ApprovalRecord['status']; taskId?: string } = {}) {
    return this.store.listApprovals(filter);
  }

  /**
   * Decide an approval. Approvals are bound to the exact branch head; if the branch moved since the
   * request, the approval is expired instead of being reused for a different artifact.
   */
  async decideApproval(
    id: string,
    decision: 'approve' | 'reject',
    actor: string,
    note: string | null,
    opts: { merge?: boolean } = {},
  ) {
    const approval = await this.store.getApproval(id);
    if (!approval) throw new FactoryError('NOT_FOUND', `approval ${id} not found`);
    if (approval.status !== 'pending')
      throw new FactoryError('VALIDATION_FAILED', `approval already ${approval.status}`);
    const task = await this.getTask(approval.taskId);
    const project = await this.getProject(task.projectId);
    const correlationId = randomUUID();
    const ids = { projectId: task.projectId, taskId: task.id, correlationId };
    if (Date.parse(approval.expiresAt) < Date.now()) {
      await this.store.decideApproval(id, 'expired', 'system', 'approval window elapsed');
      await this.parkAfterExpiry(task, ids, 'approval window elapsed');
      throw new FactoryError(
        'VALIDATION_FAILED',
        'approval expired; the task is BLOCKED — retry it to run again',
      );
    }
    const head = (
      await git(project.repositoryPath, ['rev-parse', '--verify', `refs/heads/${approval.boundRef}`], {
        allowFailure: true,
      })
    ).stdout.trim();
    if (head !== approval.boundSha) {
      await this.store.decideApproval(
        id,
        'expired',
        'system',
        `branch moved from ${approval.boundSha} to ${head || 'missing'}`,
      );
      await this.parkAfterExpiry(
        task,
        ids,
        `branch moved from ${approval.boundSha.slice(0, 12)} after approval was requested`,
      );
      throw new FactoryError(
        'VALIDATION_FAILED',
        'approval no longer matches the branch head; the task is BLOCKED — retry it for a new review',
      );
    }
    if (task.state !== 'APPROVAL_PENDING')
      throw new FactoryError('INVALID_TRANSITION', `task is ${task.state}`);
    if (decision === 'approve') {
      const decided = await this.store.decideApproval(id, 'approved', actor, note);
      transition(task.state, 'APPROVED', 'human approval');
      await this.store.transitionTask(
        task.id,
        task.state,
        'APPROVED',
        makeEvent('task.transitioned', ids, actor, {
          from: task.state,
          to: 'APPROVED',
          reason: `approved by ${actor}`,
          approvalId: id,
          boundSha: approval.boundSha,
        }),
      );
      await this.publishAudit(makeEvent('approval.granted', ids, actor, { approvalId: id, note }));
      if (opts.merge) await this.enqueueMerge(task.id, actor);
      return decided;
    }
    const decided = await this.store.decideApproval(id, 'rejected', actor, note);
    await this.store.transitionTask(
      task.id,
      'APPROVAL_PENDING',
      'REWORK_REQUIRED',
      makeEvent('task.transitioned', ids, actor, {
        from: 'APPROVAL_PENDING',
        to: 'REWORK_REQUIRED',
        reason: `rejected by ${actor}: ${note ?? ''}`,
      }),
    );
    await this.store.transitionTask(
      task.id,
      'REWORK_REQUIRED',
      'BLOCKED',
      makeEvent('task.transitioned', ids, actor, {
        from: 'REWORK_REQUIRED',
        to: 'BLOCKED',
        reason: 'awaiting human direction after rejection (use retry to start a new run)',
      }),
    );
    await this.publishAudit(makeEvent('approval.rejected', ids, actor, { approvalId: id, note }));
    return decided;
  }

  /**
   * An expired approval must not strand its task in APPROVAL_PENDING: move it (like a rejection) to
   * BLOCKED, from where a retry starts a new run with a fresh review and approval.
   */
  private async parkAfterExpiry(
    task: TaskRecord,
    ids: { projectId: string; taskId: string; correlationId: string },
    why: string,
  ) {
    if (task.state !== 'APPROVAL_PENDING') return;
    await this.store.transitionTask(
      task.id,
      'APPROVAL_PENDING',
      'REWORK_REQUIRED',
      makeEvent('task.transitioned', ids, 'system', {
        from: 'APPROVAL_PENDING',
        to: 'REWORK_REQUIRED',
        reason: `approval expired: ${why}`,
      }),
    );
    const e = makeEvent('task.transitioned', ids, 'system', {
      from: 'REWORK_REQUIRED',
      to: 'BLOCKED',
      reason: 'approval expired; retry to run the task again',
    });
    await this.store.transitionTask(task.id, 'REWORK_REQUIRED', 'BLOCKED', e);
    this.bus.publish(e);
  }

  async providerStatus(
    force = false,
  ): Promise<Array<{ health: ProviderHealth; capabilities: ProviderCapabilities | null }>> {
    const health = await this.providers.healthAll(force);
    return Promise.all(
      health.map(async (h) => ({
        health: h,
        capabilities: await this.providers
          .get(h.provider)
          .getCapabilities()
          .catch(() => null),
      })),
    );
  }

  audit(filter: { taskId?: string; projectId?: string; limit?: number }) {
    return this.store.listAudit(filter);
  }

  getExecution(id: string) {
    return this.store.getExecution(id);
  }
}
