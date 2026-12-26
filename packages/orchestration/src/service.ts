import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import {
  AcceptFindingInputSchema,
  EFFORT_LEVELS,
  EXECUTION_MODES,
  ExecutionModeSchema,
  FACTORY_SCOPE,
  FactoryError,
  KnowledgeCreateSchema,
  KnowledgeKindSchema,
  KnowledgeStatusSchema,
  KnowledgeUpdateSchema,
  ModelSettingsSchema,
  ProjectCreateSchema,
  ProjectUpdateSchema,
  SpecificationCreateSchema,
  OperationalPlanInputSchema,
  SpecificationApprovalSchema,
  SpecificationDecisionSchema,
  SpecificationEditInputSchema,
  SpecificationStateSchema,
  TaskCreateSchema,
  TaskGraphCreateSchema,
  TaskCriterionSchema,
  TaskPlanningSchema,
  overlayModelSettings,
  type AcceptedFinding,
  type ModelSettingsView,
  type ProviderCapabilities,
  type ProviderHealth,
  type TaskKind,
  type TaskState,
} from '@factory/contracts';
import {
  ACTIVE_STATES,
  ROLES,
  assertSpecificationTransition,
  STACK_FILES,
  classifyRisk,
  componentDiagram,
  designDocument,
  entityDiagram,
  generatePipeline,
  type GeneratedFile,
  openApi,
  planningFor,
  checkedByPerson,
  criterionText,
  markCriterion,
  proposeTestMatrix,
  addDecisions,
  answerDecisions,
  decisionsForTask,
  humanDecisions,
  noteDecisions,
  specificationChanges,
  topologicalOrder,
  transition,
} from '@factory/domain';
import { readBlobs, readTree } from '@factory/code-index';
import { evaluateGateCommand } from '@factory/policy-engine';
import { git } from '@factory/workspace-manager';
import { ensurePrompts } from './prompts.js';
import { makeEvent, type EventBus } from './events.js';
import type { ProviderRegistry } from './providers.js';
import { MODEL_SETTINGS_KEY, type Orchestrator } from './run-task.js';
import { enqueueTaskRun } from './scheduling.js';
import { assembleContext } from './context.js';
import { toMaterials } from './materials.js';
import { currentSpecification, decisionsOf } from './specification-view.js';
import { isWaiting } from './waiting.js';
import { traceDocument, traceSource, traceSpecification } from './trace.js';
import { executionReport } from './report.js';
import {
  specificationCheckJobKey,
  specificationJobKey,
  validateSpecificationPlan,
  type SpecificationWorkflow,
} from './run-spec.js';
import type {
  ApprovalRecord,
  FactoryStore,
  ProjectRecord,
  SpecificationRecord,
  TaskRecord,
} from './store.js';
import { editedSince } from './store.js';

/** Traceability carried from an approved specification into the tasks it creates. */
interface TaskTrace {
  specificationId: string;
  requirementIds: string[];
  planRef: string;
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'project';

/** The gates of a project on the host have no way to a network that this machine is not on either. */
function assertServicesUsable(sandbox: { mode: string; services?: readonly unknown[] | undefined }) {
  if (sandbox.mode === 'host' && sandbox.services?.length)
    throw new FactoryError(
      'VALIDATION_FAILED',
      'services need the gates to run in a container: remove the services first, or keep the isolation on',
    );
}
/** Not running, not waiting for a decision about what was built, and not over. */
const CRITERIA_OPEN: ReadonlySet<TaskState> = new Set([
  'DRAFT',
  'SPECIFIED',
  'PLANNED',
  'READY',
  'BLOCKED',
  'FAILED',
  'PAUSED',
  'TIMED_OUT',
  'BUDGET_EXHAUSTED',
  'POLICY_VIOLATION',
]);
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
    private readonly specifications?: SpecificationWorkflow,
    private readonly readIssue?: (url: string) => Promise<{ title: string; content: string; origin: string }>,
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
    assertServicesUsable(p.sandbox);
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
    const id = randomUUID();
    const e = makeEvent('project.created', { projectId: id, correlationId: randomUUID() }, actor, {
      name: p.name,
      slug,
      repositoryPath: top,
    });
    const project = await this.store.createProject(
      {
        id,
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
        scanners: p.scanners,
        quality: p.quality,
        delivery: p.delivery,
      },
      e,
    );
    this.bus.publish(e);
    return project;
  }

  /** Change scheduling or budget. Turning auto-run on starts the project's READY tasks. */
  async updateProject(id: string, input: unknown, actor: string): Promise<ProjectRecord> {
    const { quality, ...patch } = ProjectUpdateSchema.parse(input);
    const before = await this.getProject(id);
    if (patch.delivery?.build.length) {
      // Otherwise the next release is the first to say so, after all its tests.
      const { decision, reason } = evaluateGateCommand(patch.delivery.build);
      if (decision !== 'allow')
        throw new FactoryError('VALIDATION_FAILED', `the build command would never run: ${reason}`);
    }
    // Services are a section of their own: whoever changes the image does not have to know them.
    const sandbox = patch.sandbox && {
      ...patch.sandbox,
      services: patch.sandbox.services ?? before.sandbox.services,
    };
    if (sandbox) assertServicesUsable(sandbox);
    const project = await this.store.updateProject(id, {
      ...patch,
      ...(sandbox ? { sandbox } : {}),
      // Section by section: rules edited in one place never reset the test or risk policy.
      ...(quality ? { quality: { ...before.quality, ...quality } } : {}),
      // Building images is a decision of its own: whoever does not mention it does not change it.
      ...(patch.scanners
        ? {
            scanners: {
              ...patch.scanners,
              infrastructure: {
                buildImages: before.scanners.infrastructure.buildImages ?? false,
                ...patch.scanners.infrastructure,
              },
            },
          }
        : {}),
    });
    await this.publishAudit(
      makeEvent('project.updated', { projectId: id, correlationId: randomUUID() }, actor, {
        ...patch,
        ...(quality ? { quality } : {}),
      }),
    );
    if (project.scheduling.autoRun && !before.scheduling.autoRun)
      for (const t of await this.store.listTasks({ projectId: id, state: 'READY' }))
        await enqueueTaskRun(this.store, this.bus, t, 'scheduler', 'auto-run enabled');
    return project;
  }

  /**
   * Model and effort settings: what was saved in the factory, what the environment sets, and what
   * executions use (saved overlaid on environment; anything unset is the provider CLI's default).
   */
  async getModelSettings(): Promise<ModelSettingsView & { version: number }> {
    const saved = await this.store.getSetting(MODEL_SETTINGS_KEY);
    const environment = this.orchestrator.config.modelSettings ?? {};
    const parsed = ModelSettingsSchema.safeParse(saved?.value ?? {});
    const savedSettings = parsed.success ? parsed.data : {};
    return {
      saved: savedSettings,
      environment,
      effective: overlayModelSettings(environment, savedSettings),
      effortLevels: EFFORT_LEVELS,
      modes: EXECUTION_MODES,
      version: saved?.version ?? 0,
      updatedAt: saved?.updatedAt ?? null,
      updatedBy: saved?.updatedBy ?? null,
    };
  }

  /**
   * Replace the saved model settings. `version` is the one the caller read: if someone saved in the
   * meantime the update is refused (409) rather than silently overwriting their change. Applies to the
   * next execution; running executions keep what they started with.
   */
  async updateModelSettings(input: unknown, actor: string) {
    const { settings, version } = z
      .object({ settings: ModelSettingsSchema, version: z.number().int().min(0) })
      .strict()
      .parse(input);
    const before = await this.getModelSettings();
    const e = makeEvent(
      'settings.updated',
      { projectId: FACTORY_SCOPE, correlationId: randomUUID() },
      actor,
      {
        key: MODEL_SETTINGS_KEY,
        before: before.saved,
        after: settings,
      },
    );
    await this.store.saveSetting(MODEL_SETTINGS_KEY, settings, version, actor, e);
    this.bus.publish(e);
    return this.getModelSettings();
  }

  /** Reported provider usage of a project against its budget. */
  async projectUsage(id: string) {
    const project = await this.getProject(id);
    return { budget: project.budget, usage: await this.store.projectUsage(id) };
  }

  /** What the project took to build: usage, repairs, findings and every decision of a person. */
  projectReport(id: string) {
    return executionReport(this.store, id);
  }

  /**
   * Create several tasks with dependencies between them (refs local to the request, or ids of
   * existing tasks). Everything is validated, including cycles, before any task is created.
   */
  async createTaskGraph(
    projectId: string,
    input: unknown,
    actor: string,
    traces: ReadonlyMap<string, TaskTrace> = new Map(),
  ) {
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
          traces.get(ref),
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

  /** A project that takes new work. */
  async openProject(id: string) {
    const p = await this.getProject(id);
    if (p.archivedAt)
      throw new FactoryError('INVALID_TRANSITION', `${p.name} is archived: restore it before adding work`);
    return p;
  }

  /** Put a project away, or take it back. Nothing is deleted. */
  async archiveProject(id: string, archived: boolean, actor: string): Promise<ProjectRecord> {
    const p = await this.getProject(id);
    if (archived === !!p.archivedAt) return p;
    if (archived) {
      const busy = [
        ...(await this.store.listTasks({ projectId: id })).filter(
          (t) => ACTIVE_STATES.has(t.state) || t.state === 'MERGING',
        ),
        ...(await this.store.listSpecifications({ projectId: id, state: 'DRAFTING' })),
        ...(await this.store.listDeployments(id))
          .filter((d) => d.state === 'DEPLOYING')
          .map(() => ({ key: 'a deployment' })),
      ];
      if (busy.length)
        throw new FactoryError(
          'INVALID_TRANSITION',
          `${busy.map((b) => b.key).join(', ')} is still running: wait or cancel it first`,
        );
    }
    const project = await this.store.updateProject(id, {
      archivedAt: archived ? new Date().toISOString() : null,
    });
    await this.publishAudit(
      makeEvent(
        archived ? 'project.archived' : 'project.restored',
        { projectId: id, correlationId: randomUUID() },
        actor,
        { name: p.name },
      ),
    );
    return project;
  }

  /** Create a task, classify its risk, validate the specification (Gate A) and move it to READY or BLOCKED. */
  async createTask(
    input: unknown,
    actor: string,
    trace?: TaskTrace,
    origin: Partial<Pick<TaskRecord, 'generated' | 'generatedFrom' | 'workflow' | 'materials'>> = {},
  ): Promise<TaskRecord> {
    const parsed = TaskCreateSchema.parse(input);
    // A dependency listed twice is one dependency (and would violate the dependency table's key).
    const t = { ...parsed, dependsOn: [...new Set(parsed.dependsOn)] };
    const project = await this.openProject(t.projectId);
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
        ...origin,
        ...(trace
          ? {
              specificationId: trace.specificationId,
              requirementIds: trace.requirementIds,
              planRef: trace.planRef,
            }
          : {}),
      },
      makeEvent('task.created', { projectId: project.id, taskId, correlationId }, actor, {
        key,
        title: t.title,
        ...(trace ? { specificationId: trace.specificationId, requirementIds: trace.requirementIds } : {}),
        risk: risk.level,
        riskReasons: risk.reasons,
        ...(origin.workflow ? { workflow: origin.workflow } : {}),
        ...(origin.materials?.length
          ? {
              materials: origin.materials.map(({ id, title, origin: o, sha256 }) => ({
                id,
                title,
                origin: o,
                sha256,
              })),
            }
          : {}),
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
    if (unmet.length) {
      await move('BLOCKED', `waiting for dependencies: ${unmet.join(', ')}`, { unmet });
      // A prerequisite may have completed (and run its release sweep) after we read it above.
      // Re-check now that BLOCKED is persisted: either we see it completed here, or its sweep sees us.
      if (!(await this.orchestrator.unmetDependencies(task)).length) {
        try {
          await move('READY', 'dependencies completed while the task was being created');
        } catch (e) {
          if (!(e instanceof FactoryError && e.code === 'INVALID_TRANSITION')) throw e;
          task = await this.getTask(task.id); // the prerequisite's sweep released it first
        }
      }
    } else await move('READY', 'all dependencies satisfied');
    if (task.state === 'READY' && project.scheduling.autoRun)
      await enqueueTaskRun(this.store, this.bus, task, 'scheduler', 'auto-run');
    return task;
  }

  // ---- Specifications (M8): idea → requirements → decisions → task graph, approved by a human ----

  /** The agent organization: every role's charter, permissions and output contract. */
  listRoles() {
    return Object.values(ROLES);
  }

  async createSpecification(input: unknown, actor: string): Promise<SpecificationRecord> {
    const s = SpecificationCreateSchema.parse(input);
    const project = await this.openProject(s.projectId);
    for (const p of [s.authorProvider, s.criticProvider])
      if (p && !this.providers.ids().includes(p))
        throw new FactoryError('VALIDATION_FAILED', `provider ${p} is not registered`);
    if (s.issues.length && !this.readIssue)
      throw new FactoryError('VALIDATION_FAILED', 'reading issues is not set up in this factory');
    // Read before anything is stored: an issue that cannot be read stops here.
    const issues = await Promise.all(s.issues.map((url) => this.readIssue!(url)));
    const id = randomUUID();
    const key = await this.store.nextSpecificationKey(project.id);
    const created = makeEvent(
      'specification.created',
      { projectId: project.id, workflowId: id, correlationId: randomUUID() },
      actor,
      { specification: key, title: s.title },
    );
    const spec = await this.store.createSpecification(
      {
        id,
        projectId: project.id,
        key,
        title: s.title,
        idea: s.idea.trim(),
        sources: toMaterials([
          ...s.documents.map((d) => ({ ...d, origin: 'document supplied by a person' })),
          ...issues,
        ]),
        intake: s.intake ?? null,
        decisions: addDecisions(
          [],
          (s.intake?.constraints ?? []).map((text) => ({ kind: 'constraint', text })),
          { by: actor, at: new Date().toISOString(), run: 1 },
        ),
        authorProvider: s.authorProvider ?? null,
        criticProvider: s.criticProvider ?? null,
        designReview: s.designReview,
        createdBy: actor,
      },
      created,
    );
    this.bus.publish(created);
    await this.enqueueSpecification(spec, actor);
    return spec;
  }

  private async enqueueSpecification(spec: SpecificationRecord, actor: string) {
    const job = await this.store.enqueueJob({
      type: 'run_specification',
      specificationId: spec.id,
      idempotencyKey: specificationJobKey(spec.id, spec.runNumber),
    });
    await this.publishAudit(
      makeEvent(
        'job.enqueued',
        { projectId: spec.projectId, workflowId: spec.id, correlationId: job.id },
        actor,
        { jobId: job.id, type: job.type, specification: spec.key },
      ),
    );
    return job;
  }

  /** Try again now instead of waiting for the time the provider gave. */
  async continueSpecification(id: string, actor: string) {
    const spec = await this.getSpecification(id);
    if (!spec.waiting)
      throw new FactoryError('INVALID_TRANSITION', `${spec.key} is not waiting for a usage limit`);
    const next = await this.store.setSpecificationWaiting(spec, null);
    if (!next) throw new FactoryError('INVALID_TRANSITION', `${spec.key} changed meanwhile: reload it`);
    if (next.state === 'DRAFTING') await this.enqueueSpecification(next, actor);
    await this.store.hurryJobs({ specificationId: id }); // also a check of an edited version
    return next;
  }

  async getSpecification(id: string) {
    const s = await this.store.getSpecification(id);
    if (!s) throw new FactoryError('NOT_FOUND', `specification ${id} not found`);
    return s;
  }

  listSpecifications(filter: { projectId?: string; state?: string } = {}) {
    return this.store.listSpecifications({
      ...(filter.projectId ? { projectId: filter.projectId } : {}),
      ...(filter.state ? { state: SpecificationStateSchema.parse(filter.state) } : {}),
    });
  }

  /** Everything an approver needs: the outputs, the validation result, the executions and the tasks. */
  async specificationDetail(id: string) {
    const spec = await this.getSpecification(id);
    const { agents, ...current } = currentSpecification(spec);
    const issues =
      current.product && current.design ? validateSpecificationPlan(current.product, current.design) : [];
    const changes =
      spec.edit && agents.product && agents.design
        ? specificationChanges({ product: agents.product, design: agents.design, answers: [] }, spec.edit)
        : [];
    const executions = await this.store.listSpecificationExecutions(id);
    const tasks = (await this.store.listTasks({ projectId: spec.projectId })).filter(
      (t) => t.specificationId === id,
    );
    // `agents` is their own version, kept as it was; `changes` is what people changed in it.
    return { specification: spec, ...current, agents, changes, issues, executions, tasks };
  }

  /**
   * Save a person's edit while the specification waits for review. An edit that breaks the plan is kept
   * as work in progress, with its issues; it cannot be approved until they are fixed.
   */
  async editSpecification(id: string, actor: string, input: unknown) {
    const { revision, product, design, answers } = SpecificationEditInputSchema.parse(input);
    const spec = await this.getSpecification(id);
    if (spec.state !== 'REVIEW_PENDING')
      throw new FactoryError(
        'INVALID_TRANSITION',
        `specification ${spec.key} is ${spec.state}: it can be edited only while it waits for approval`,
      );
    if (spec.revision !== revision)
      throw new FactoryError('INVALID_TRANSITION', editedSince(spec.key, spec.revision, revision));
    const unknown = answers.find((a) => !product.openQuestions.includes(a.question));
    if (unknown)
      throw new FactoryError('VALIDATION_FAILED', `not an open question of ${spec.key}: ${unknown.question}`);
    const before = currentSpecification(spec);
    if (!before.product || !before.design)
      throw new FactoryError('VALIDATION_FAILED', `specification ${spec.key} has no complete plan`);
    const changes = specificationChanges(
      { product: before.product, design: before.design, answers: before.answers },
      { product, design, answers },
    );
    if (!changes.length) return this.specificationDetail(id);
    const issues = validateSpecificationPlan(product, design);
    const e = makeEvent(
      'specification.edited',
      { projectId: spec.projectId, workflowId: spec.id, correlationId: randomUUID() },
      actor,
      { specification: spec.key, revision: revision + 1, changes, issues },
    );
    const at = new Date().toISOString();
    await this.store.saveSpecificationEdit(
      id,
      spec.runNumber,
      revision,
      { product, design, answers, editedBy: actor, editedAt: at },
      answerDecisions(decisionsOf(spec), answers, { by: actor, at, run: spec.runNumber }),
      e,
    );
    this.bus.publish(e);
    return this.specificationDetail(id);
  }

  /** Ask the analyst to check the edited version. Optional: approval does not wait for it. */
  async checkSpecification(id: string, actor: string) {
    const spec = await this.getSpecification(id);
    if (spec.state !== 'REVIEW_PENDING' || !spec.edit)
      throw new FactoryError(
        'INVALID_TRANSITION',
        `${spec.key}: only an edited specification waiting for approval can be checked again`,
      );
    if (spec.check && spec.check.status !== 'failed')
      throw new FactoryError(
        'INVALID_TRANSITION',
        `${spec.key} revision ${spec.revision} is already checked`,
      );
    const queued = await this.store.saveSpecificationCheck(id, spec.runNumber, {
      revision: spec.revision,
      status: 'queued',
    });
    if (!queued) throw new FactoryError('INVALID_TRANSITION', `${spec.key} changed meanwhile: reload it`);
    const job = await this.store
      .enqueueJob({
        type: 'check_specification',
        specificationId: id,
        idempotencyKey: specificationCheckJobKey(id, spec.runNumber, spec.revision),
      })
      .catch(async (e: Error) => {
        // Never leave it waiting for a job that does not exist.
        await this.store.saveSpecificationCheck(id, spec.runNumber, {
          revision: spec.revision,
          status: 'failed',
          reason: 'could not be queued',
        });
        throw e;
      });
    await this.publishAudit(
      makeEvent('job.enqueued', { projectId: spec.projectId, workflowId: id, correlationId: job.id }, actor, {
        jobId: job.id,
        type: job.type,
        specification: spec.key,
        revision: spec.revision,
      }),
    );
    return queued;
  }

  /** The design as one document: diagrams, OpenAPI, data model, threats. Generated, so it cannot be stale. */
  async designDocument(id: string) {
    const spec = await this.getSpecification(id);
    const { design, product } = currentSpecification(spec);
    if (!design) throw new FactoryError('NOT_FOUND', `${spec.key} has no design yet`);
    const title = product?.title ?? spec.title;
    return {
      markdown: designDocument(title, design),
      diagrams: {
        context: componentDiagram(design, 'context', title),
        containers: componentDiagram(design, 'containers', title),
        entities: design.dataModel.length ? entityDiagram(design.dataModel) : null,
      },
      openapi: design.api.length ? openApi(title, design.api, design.dataModel) : null,
    };
  }

  /** Each requirement with its tasks, tests, review, approval and commit. */
  async traceSpecification(id: string) {
    const spec = await this.getSpecification(id);
    const trace = await traceSpecification(this.store, await this.getProject(spec.projectId), spec);
    return { ...trace, markdown: traceDocument(trace) };
  }

  /** From a commit or a file back to the requirement it exists for. */
  async traceSource(projectId: string, query: { commit?: string; path?: string }) {
    const project = await this.getProject(projectId);
    if (query.commit) return traceSource(this.store, project, { commit: query.commit });
    if (query.path) return traceSource(this.store, project, { path: query.path });
    throw new FactoryError('VALIDATION_FAILED', 'give a commit or a path');
  }

  private async moveSpecification(
    spec: SpecificationRecord,
    to: SpecificationRecord['state'],
    actor: string,
    reason: string,
    patch: Parameters<FactoryStore['transitionSpecification']>[4] = {},
  ) {
    assertSpecificationTransition(spec.state, to);
    const e = makeEvent(
      'specification.transitioned',
      { projectId: spec.projectId, workflowId: spec.id, correlationId: randomUUID() },
      actor,
      { specification: spec.key, from: spec.state, to, reason },
    );
    // The reason shown with the state is the one that moved it there, never a stale earlier one.
    const outcome = { ...(patch.outcome ?? spec.outcome), reason };
    // Guarded by the run the caller read: a decision about one run never applies to a newer run.
    const next = await this.store.transitionSpecification(
      spec.id,
      spec.state,
      to,
      e,
      { ...patch, outcome },
      // …and a decision about one edit never applies to a later edit.
      { runNumber: spec.runNumber, revision: spec.revision },
    );
    this.bus.publish(e);
    return next;
  }

  /**
   * Approve a specification: its plan is validated again, its tasks are created with traceability
   * (and scheduled like any other task), and its decisions become active project knowledge.
   */
  async approveSpecification(id: string, actor: string, input: unknown = {}) {
    const { note, revision, planning } = SpecificationApprovalSchema.parse(input);
    const spec = await this.getSpecification(id);
    if (spec.state !== 'REVIEW_PENDING')
      throw new FactoryError(
        'INVALID_TRANSITION',
        `specification ${spec.key} is ${spec.state}, not REVIEW_PENDING`,
      );
    if (revision === undefined && spec.edit)
      throw new FactoryError(
        'VALIDATION_FAILED',
        `${spec.key} was edited by ${spec.edit.editedBy}: name the revision you approve (${spec.revision})`,
      );
    if (revision !== undefined && revision !== spec.revision)
      throw new FactoryError('INVALID_TRANSITION', editedSince(spec.key, spec.revision, revision));
    const { product, design, decisions, agents } = currentSpecification(spec);
    if (!product || !design)
      throw new FactoryError('VALIDATION_FAILED', `specification ${spec.key} has no complete plan`);
    const issues = validateSpecificationPlan(product, design);
    if (issues.length)
      throw new FactoryError('VALIDATION_FAILED', `specification ${spec.key} plan is invalid`, { issues });
    // Claim the approval first (compare-and-set): a concurrent approval fails here, before any task exists.
    const how = planning === 'auto' ? '' : `, planning of its tasks: ${planning}`;
    let current = await this.moveSpecification(spec, 'APPROVED', actor, `approved by a human${how}`, {
      decidedBy: actor,
      decidedAt: new Date().toISOString(),
      decisionNote: note ?? null,
    });
    const requirements = new Map(product.requirements.map((r) => [r.id, r]));
    const graph = {
      tasks: design.tasks.map((t) => {
        const decided = decisionsForTask(t.requirementIds, decisions);
        return {
          ref: t.ref,
          kind: t.kind,
          title: t.title,
          objective: t.objective,
          description: [
            `From ${spec.key} (${spec.title}). Implements:`,
            ...t.requirementIds.map((r) => `- ${r}: ${requirements.get(r)?.statement ?? ''}`),
            humanDecisions(t.requirementIds, agents.product ?? product, product, decided),
          ]
            .filter(Boolean)
            .join('\n'),
          acceptanceCriteria: [
            ...t.acceptanceCriteria,
            ...(decided.length
              ? [
                  `As far as they concern this task, these decisions in the description are followed: ${decided.map((d) => d.id).join(', ')}`,
                ]
              : []),
          ],
          allowedPaths: t.allowedPaths,
          requiredTests: t.requiredTests.map((k) => `${k} tests`),
          role: t.role,
          dependsOn: t.dependsOn,
          planning,
        };
      }),
    };
    const traces = new Map(
      design.tasks.map((t) => [
        t.ref,
        { specificationId: spec.id, requirementIds: t.requirementIds, planRef: t.ref },
      ]),
    );
    let created: Awaited<ReturnType<FactoryService['createTaskGraph']>>;
    const decisionIds: string[] = [];
    // Everything the approval produces is inside one rollback boundary.
    try {
      // Decisions first: with auto-run, a created task can start at once and must already find them
      // in its context.
      for (const d of design.decisions) {
        const k = await this.store.createKnowledge({
          projectId: spec.projectId,
          kind: 'decision',
          title: `${spec.key} ${d.id}: ${d.title}`.slice(0, 200),
          body: [
            `Context: ${d.context}`,
            `Decision: ${d.decision}`,
            `Consequences: ${d.consequences}`,
            d.alternatives.length ? `Alternatives considered: ${d.alternatives.join('; ')}` : '',
          ]
            .filter(Boolean)
            .join('\n')
            .slice(0, 4000),
          appliesTo: [],
          roles: [],
          taskKinds: [],
          tags: ['specification', spec.key.toLowerCase()],
          status: 'active', // the human approved the specification and its decisions together
          source: 'factory',
          provenance: { specificationId: spec.id, decisionId: d.id, approvedBy: actor },
          createdBy: actor,
        });
        decisionIds.push(k.id);
      }
      // Approving the design approves its rules. Before the tasks: the first gate run must know them.
      const { quality } = await this.getProject(spec.projectId);
      const known = new Set(quality.architecture.rules.map((r) => r.id));
      const rules = design.architectureRules.filter((r) => !known.has(r.id));
      if (rules.length)
        await this.updateProject(
          spec.projectId,
          {
            quality: {
              architecture: { ...quality.architecture, rules: [...quality.architecture.rules, ...rules] },
            },
          },
          actor,
        );
      created = await this.createTaskGraph(spec.projectId, graph, actor, traces);
    } catch (e) {
      const made = (await this.store.listTasks({ projectId: spec.projectId })).filter(
        (t) => t.specificationId === spec.id,
      );
      // Nothing was created: undo the approval (and its decisions) so it can be retried.
      // Otherwise keep it and say so.
      if (!made.length) {
        for (const k of decisionIds)
          await this.store.updateKnowledge(k, { status: 'archived' }, { author: actor });
        await this.moveSpecification(
          current,
          'REVIEW_PENDING',
          actor,
          `task creation failed: ${(e as Error).message}`,
        );
      }
      throw e;
    }
    // createTaskGraph already published task_graph.created; this records what the approval produced.
    const e = makeEvent(
      'specification.tasks.created',
      { projectId: spec.projectId, workflowId: spec.id, correlationId: randomUUID() },
      actor,
      {
        specification: spec.key,
        tasks: created.map((c) => ({ ref: c.ref, key: c.task.key })),
        decisions: decisionIds.length,
      },
    );
    // Same state: records what the approval produced, guarded by the compare-and-set.
    current = await this.store.transitionSpecification(spec.id, 'APPROVED', 'APPROVED', e, {
      createdTaskIds: created.map((c) => c.task.id),
      outcome: {
        ...current.outcome,
        reason: `approved: ${created.length} task${created.length === 1 ? '' : 's'} created, ${decisionIds.length} decision${decisionIds.length === 1 ? '' : 's'} activated`,
        decisionKnowledgeIds: decisionIds,
        taskRefs: Object.fromEntries(created.map((c) => [c.ref, c.task.id])),
      },
    });
    this.bus.publish(e);
    return { specification: current, tasks: created };
  }

  async rejectSpecification(id: string, actor: string, input: unknown = {}) {
    const { note } = SpecificationDecisionSchema.parse(input);
    const spec = await this.getSpecification(id);
    return this.moveSpecification(spec, 'REJECTED', actor, note ? `rejected: ${note}` : 'rejected', {
      decidedBy: actor,
      decidedAt: new Date().toISOString(),
      decisionNote: note ?? null,
    });
  }

  /** Start a new run of a failed, rejected or cancelled specification, optionally with feedback for the agents. */
  async rerunSpecification(id: string, actor: string, input: unknown = {}) {
    const { note } = SpecificationDecisionSchema.parse(input);
    const spec = await this.getSpecification(id);
    const next = await this.moveSpecification(spec, 'DRAFTING', actor, 'rerun requested', {
      runNumber: spec.runNumber + 1,
      stages: {},
      edit: null,
      // Never reset: a version seen in this run must not pass for one of the next run.
      revision: spec.revision + 1,
      check: null,
      decisions: addDecisions(decisionsOf(spec), noteDecisions(note ?? ''), {
        by: actor,
        at: new Date().toISOString(),
        run: spec.runNumber + 1,
      }),
      outcome: note ? { feedback: note } : {},
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
    });
    await this.enqueueSpecification(next, actor);
    return next;
  }

  async cancelSpecification(id: string, actor: string) {
    const spec = await this.getSpecification(id);
    const next = await this.moveSpecification(spec, 'CANCELLED', actor, 'cancelled');
    await this.specifications?.cancel(id);
    return next;
  }

  /** The kinds of test the project seems to need, from the files on its default branch. Changes nothing. */
  async proposeTests(projectId: string) {
    const project = await this.getProject(projectId);
    const tree = await readTree(project.repositoryPath, project.defaultBranch);
    const files = [...tree.values()].filter(
      (f) => STACK_FILES.test(f.path) && !f.path.split('/').includes('node_modules') && f.size < 1_000_000,
    );
    const contents = await readBlobs(
      project.repositoryPath,
      files.map((f) => f.oid),
    );
    const proposal = proposeTestMatrix(
      files.map((f) => ({ path: f.path, text: contents.get(f.oid)! })),
      [...tree.keys()],
    );
    return {
      ...proposal,
      configured: project.gates.filter((g) => g.gate === 'D' && g.type).map((g) => g.type),
      confirmed: project.quality.tests.matrix,
    };
  }

  /** What a critical change will do, how it is verified and how it is undone. Replacing it needs a new approval. */
  async attachOperationalPlan(taskId: string, actor: string, input: unknown) {
    const plan = OperationalPlanInputSchema.parse(input);
    const task = await this.getTask(taskId);
    if (!['READY', 'BLOCKED', 'PLANNED', 'SPECIFIED'].includes(task.state))
      throw new FactoryError(
        'INVALID_TRANSITION',
        `${task.key} is ${task.state}: too late for an operational plan`,
      );
    const updated = await this.store.updateTask(taskId, {
      operationalPlan: {
        ...plan,
        id: randomUUID(),
        attachedBy: actor,
        attachedAt: new Date().toISOString(),
        approvedBy: null,
        approvedAt: null,
      },
    });
    await this.publishAudit(
      makeEvent(
        'task.operational_plan.attached',
        { projectId: task.projectId, taskId, correlationId: randomUUID() },
        actor,
        { key: task.key, ...plan },
      ),
    );
    return updated;
  }

  /** `seen` is the plan the person read. */
  async approveOperationalPlan(taskId: string, actor: string, seen: string) {
    const task = await this.getTask(taskId);
    const plan = task.operationalPlan;
    if (!plan) throw new FactoryError('VALIDATION_FAILED', `${task.key} has no operational plan`);
    if (plan.id !== seen)
      throw new FactoryError('INVALID_TRANSITION', 'the plan was changed after you read it: read it again');
    if (plan.approvedAt) return task;
    const updated = await this.store.updateTask(
      taskId,
      { operationalPlan: { ...plan, approvedBy: actor, approvedAt: new Date().toISOString() } },
      { operationalPlan: plan.id },
    );
    await this.publishAudit(
      makeEvent(
        'task.operational_plan.approved',
        { projectId: task.projectId, taskId, correlationId: randomUUID() },
        actor,
        { key: task.key, plan: plan.id, attachedBy: plan.attachedBy },
      ),
    );
    return updated;
  }

  /** A person accepts that tests were removed, skipped or weakened: exactly the listed ones, nothing later. */
  async acceptWeakenedTests(taskId: string, actor: string, input: unknown) {
    const { tests, reason } = z
      .object({ tests: z.array(z.string().min(1)).min(1), reason: z.string().trim().min(1).max(2000) })
      .parse(input);
    const task = await this.getTask(taskId);
    const unknown = tests.filter((t) => !task.weakenedTests.includes(t));
    if (unknown.length)
      throw new FactoryError(
        'VALIDATION_FAILED',
        `not a weakened test of ${task.key}: ${unknown.join(', ')}`,
      );
    const updated = await this.store.updateTask(taskId, {
      acceptedTests: [...new Set([...task.acceptedTests, ...tests])],
      weakenedTests: task.weakenedTests.filter((t) => !tests.includes(t)),
    });
    await this.publishAudit(
      makeEvent(
        'task.tests.accepted',
        { projectId: task.projectId, taskId, correlationId: randomUUID() },
        actor,
        { key: task.key, tests, reason },
      ),
    );
    return updated;
  }

  /**
   * A person lives with one finding a gate reported, until a date. The text is taken from the gate, and
   * the next run of the gates uses the decision.
   */
  async acceptFinding(projectId: string, actor: string, input: unknown): Promise<AcceptedFinding> {
    const { taskId, releaseId, fingerprint, reason, until } = AcceptFindingInputSchema.parse(input);
    const now = new Date();
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const latest = new Date(now);
    latest.setUTCFullYear(latest.getUTCFullYear() + 1);
    if (until < day(now) || until > day(latest))
      throw new FactoryError('VALIDATION_FAILED', `the date must be between today and ${day(latest)}`);
    const project = await this.getProject(projectId);
    const source = taskId ? await this.getTask(taskId) : await this.store.getRelease(releaseId!);
    if (!source || source.projectId !== project.id)
      throw new FactoryError('NOT_FOUND', `no such ${taskId ? 'task' : 'release'} in ${project.name}`);
    const reported =
      'key' in source
        ? (await this.store.listGateResults(source.id)).flatMap((g) => g.result.findings ?? [])
        : (source.evidence?.gates ?? []).flatMap((g) => g.findings ?? []);
    const finding = reported.findLast((f) => f.fingerprint === fingerprint);
    const name = 'key' in source ? source.key : `release ${source.version}`;
    if (!finding) throw new FactoryError('NOT_FOUND', `${name} reports no finding ${fingerprint}`);
    const accepted: AcceptedFinding = {
      ...finding,
      accepted: { id: randomUUID(), projectId, reason, until, by: actor, at: now.toISOString() },
    };
    const e = makeEvent(
      'finding.accepted',
      { projectId, ...('key' in source ? { taskId: source.id } : {}), correlationId: randomUUID() },
      actor,
      { source: name, finding: finding.id, subject: finding.subject, fingerprint, reason, until },
    );
    await this.store.acceptFinding(accepted, e);
    this.bus.publish(e);
    return accepted;
  }

  async listAcceptedFindings(projectId: string): Promise<AcceptedFinding[]> {
    return this.store.listAcceptedFindings((await this.getProject(projectId)).id);
  }

  /** The finding counts again from the next run of the gates. */
  async withdrawAcceptedFinding(projectId: string, id: string, actor: string): Promise<void> {
    const found = (await this.listAcceptedFindings(projectId)).find((a) => a.accepted.id === id);
    const e = makeEvent('finding.acceptance.withdrawn', { projectId, correlationId: randomUUID() }, actor, {
      finding: found?.id,
      subject: found?.subject,
      fingerprint: found?.fingerprint,
    });
    if (!found || !(await this.store.withdrawAcceptedFinding(projectId, id, e)))
      throw new FactoryError('NOT_FOUND', `no accepted finding ${id}`);
    this.bus.publish(e);
  }

  /** Change how a task is planned, until it starts. */
  async setPlanning(taskId: string, actor: string, input: unknown) {
    const { planning } = TaskPlanningSchema.parse(input);
    const task = await this.getTask(taskId);
    if (!['READY', 'BLOCKED', 'PLANNED', 'SPECIFIED'].includes(task.state))
      throw new FactoryError(
        'INVALID_TRANSITION',
        `${task.key} is ${task.state}: its planning can change only before it runs`,
      );
    const { quality } = await this.getProject(task.projectId);
    const least = planningFor({ risk: task.risk, planning: 'none' }, quality);
    if (planning !== 'auto' && planningFor({ risk: task.risk, planning }, quality) !== planning)
      throw new FactoryError('POLICY_VIOLATION', `${task.risk} risk needs at least ${least} planning`);
    if (planning === task.planning) return task;
    const e = makeEvent(
      'task.planning.changed',
      { projectId: task.projectId, taskId, correlationId: randomUUID() },
      actor,
      { key: task.key, from: task.planning, to: planning },
    );
    // Same state: refused if the task started since it was read, so what is recorded also applies.
    const updated = await this.store.transitionTask(taskId, task.state, task.state, e, { planning });
    this.bus.publish(e);
    return updated;
  }

  /** Before a run, or between two: what an agent was already told does not change under it. */
  async setCriterion(taskId: string, actor: string, input: unknown) {
    const { criterion, person } = TaskCriterionSchema.parse(input);
    const task = await this.getTask(taskId);
    if (!CRITERIA_OPEN.has(task.state))
      throw new FactoryError(
        'INVALID_TRANSITION',
        `${task.key} is ${task.state}: who checks a criterion can change only while it does not run`,
      );
    const text = task.acceptanceCriteria[criterion - 1];
    if (text === undefined)
      throw new FactoryError('VALIDATION_FAILED', `${task.key} has no acceptance criterion ${criterion}`);
    if (checkedByPerson(text) === person) return task;
    const e = makeEvent(
      'task.criterion.changed',
      { projectId: task.projectId, taskId, correlationId: randomUUID() },
      actor,
      { key: task.key, criterion, text: criterionText(text), person },
    );
    const updated = await this.store.transitionTask(taskId, task.state, task.state, e, {
      acceptanceCriteria: task.acceptanceCriteria.map((c, i) =>
        i === criterion - 1 ? markCriterion(c, person) : c,
      ),
    });
    this.bus.publish(e);
    return updated;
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
    const runs = Array.from({ length: task.runNumber }, (_, i) => i + 1);
    const failures = await Promise.all(runs.map((run) => this.store.getStep(id, run, 'pipeline-failure', 0)));
    return {
      task,
      executions,
      gates,
      reviews,
      approvals,
      audit,
      /** What failed on the code host, with the end of the log. */
      pipelineFailures: failures.flatMap((f, i) =>
        f
          ? [
              {
                runNumber: runs[i]!,
                checks: String(f.output.checks),
                pullRequest: String(f.output.pullRequest),
                log: String(f.output.log),
              },
            ]
          : [],
      ),
      running: this.orchestrator.isRunning(id),
    };
  }

  /** Enqueue a durable run (idempotent per task run). */
  async enqueueRun(taskId: string, actor: string) {
    const task = await this.getTask(taskId);
    await this.openProject(task.projectId);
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
    // A person knows that the limit ended early: try now instead of at the time the provider gave.
    if (task.waiting) {
      await this.store.updateTask(taskId, { waiting: null });
      await this.store.hurryJobs({ taskId });
    }
    await this.publishAudit(
      makeEvent('job.enqueued', { projectId: task.projectId, taskId, correlationId: job.id }, actor, {
        jobId: job.id,
      }),
    );
    return job;
  }

  /** Run synchronously in this process (used by tests and `--wait`). */
  async runNow(taskId: string) {
    // As in enqueueRun: a person who runs a waiting task wants to try now.
    if ((await this.getTask(taskId)).waiting) await this.store.updateTask(taskId, { waiting: null });
    try {
      return await this.orchestrator.runTask(taskId);
    } catch (e) {
      const task = await this.getTask(taskId);
      if (!isWaiting(task.waiting)) throw e;
      // Nobody waits for a usage limit in a request: the job continues it.
      await enqueueTaskRun(this.store, this.bus, task, 'factory', 'waiting for a usage limit');
      // A job of an earlier wait keeps that time: let it look again and take the new one.
      await this.store.hurryJobs({ taskId });
      return task;
    }
  }

  cancelTask(taskId: string, actor: string) {
    return this.orchestrator.cancel(taskId, actor);
  }

  /** Start a new run of a failed/blocked task: new checkpoints, repair counter reset, same branch. */
  /** Every prompt version, without its text. */
  async listPrompts() {
    await ensurePrompts(this.store);
    return (await this.store.listPromptVersions()).map(({ content, ...v }) => ({
      ...v,
      chars: content.length,
    }));
  }

  /** One version with its text; the active one when no version is given. */
  async getPrompt(template: string, version?: number) {
    await ensurePrompts(this.store);
    const found = (await this.store.listPromptVersions()).find(
      (v) =>
        v.template === template && (version === undefined ? v.status === 'active' : v.version === version),
    );
    if (!found)
      throw new FactoryError(
        'NOT_FOUND',
        `prompt ${template}${version === undefined ? '' : ` v${version}`} not found`,
      );
    return found;
  }

  /** Start a new run. A note is direction for the agents: they get it with the findings still open. */
  async retryTask(taskId: string, actor: string, note?: string | null) {
    const direction = note?.trim() || null;
    const reason = direction ? `retry: ${direction}` : 'retry requested';
    const task = await this.getTask(taskId);
    const project = await this.openProject(task.projectId);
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
    // After a merge conflict, or when the change is merged but broke the target, the next run starts from
    // the current target on a fresh branch.
    const merged = await this.store.getStep(taskId, task.runNumber, 'merge-revalidation', 0);
    const archived =
      task.state === 'MERGE_CONFLICT' || merged?.output.published
        ? await this.orchestrator.archiveConflictingBranch(task)
        : null;
    const e = makeEvent(
      'task.transitioned',
      { projectId: task.projectId, taskId, correlationId: randomUUID() },
      actor,
      {
        from: task.state,
        to: 'READY',
        reason,
        newRun: task.runNumber + 1,
        note: direction,
        ...(archived ?? {}),
      },
    );
    const updated = await this.store.transitionTask(taskId, task.state, 'READY', e, {
      runNumber: task.runNumber + 1,
      reviewCycles: 0,
      // A new run publishes its own pull request; never sync a previous run's (e.g. closed) PR.
      pullRequestUrl: null,
      pullRequestNumber: null,
      checks: [],
      waiting: null,
      ...(archived ? { branch: null, baselineSha: null, worktreePath: null } : {}),
    });
    this.bus.publish(e);
    // Like a new task: a project that starts ready work by itself also starts the new run.
    if (project.scheduling.autoRun) await enqueueTaskRun(this.store, this.bus, updated, actor, 'retry');
    return updated;
  }

  /** Enqueue a durable merge of an APPROVED task (or resume an interrupted MERGING one). */
  /** One automatic repair of a failed pipeline per task; after that a person decides. */
  private async repairPipeline(task: TaskRecord, actor: string) {
    const failure = await this.store.getStep(task.id, task.runNumber, 'pipeline-failure', 0);
    if (!failure || task.generated) return;
    for (let run = 1; run < task.runNumber; run++)
      if (await this.store.getStep(task.id, run, 'pipeline-failure', 0)) return;
    const ready = await this.retryTask(task.id, actor);
    // With auto-run on, the retry has already started it.
    if (!(await this.getProject(task.projectId)).scheduling.autoRun)
      await enqueueTaskRun(this.store, this.bus, ready, actor, 'repair of a failed pipeline');
  }

  /**
   * A change written by the factory itself (a pipeline, instruction files, a new project's baseline). It
   * goes through the same gates, independent review and approval as an agent's change.
   */
  async proposeGeneratedChange(
    projectId: string,
    change: {
      title: string;
      objective: string;
      kind: TaskKind;
      criteria: string[];
      files: GeneratedFile[];
      /** The commit the files were made from, and what else in it they depend on. Default: the branch now. */
      from?: { sha: string; inputs?: readonly string[] };
    },
    actor: string,
    origin: Partial<Pick<TaskRecord, 'workflow' | 'materials'>> = {},
  ): Promise<TaskRecord> {
    const project = await this.getProject(projectId);
    const tree = await readTree(project.repositoryPath, change.from?.sha ?? project.defaultBranch);
    const present = change.files.flatMap((f) => tree.get(f.path) ?? []);
    const contents = await readBlobs(
      project.repositoryPath,
      present.map((f) => f.oid),
    );
    const files = change.files.filter((f) => {
      const old = tree.get(f.path);
      return !old || contents.get(old.oid) !== f.content;
    });
    if (!files.length)
      throw new FactoryError('VALIDATION_FAILED', 'nothing to change: the files are up to date');
    return this.createTask(
      {
        projectId,
        kind: change.kind,
        title: change.title,
        objective: change.objective,
        acceptanceCriteria: change.criteria,
        allowedPaths: files.map((f) => f.path),
        planning: 'none',
      },
      actor,
      undefined,
      {
        ...origin,
        generated: files,
        generatedFrom: [...new Set([...files.map((f) => f.path), ...(change.from?.inputs ?? [])])].map(
          (path) => ({ path, oid: tree.get(path)?.oid ?? null }),
        ),
      },
    );
  }

  /** A CI pipeline that runs the project's gates, proposed as a change to review and approve. */
  async proposePipeline(projectId: string, actor: string, input: unknown) {
    const { system } = z.object({ system: z.enum(['github-actions', 'jenkins']) }).parse(input);
    const project = await this.getProject(projectId);
    const file = generatePipeline(system, project);
    return this.proposeGeneratedChange(
      projectId,
      {
        title: `Add a ${system === 'jenkins' ? 'Jenkins' : 'GitHub Actions'} pipeline`,
        objective: `Run the project's quality gates on every change, as ${file.path}`,
        kind: 'feature',
        criteria: [
          'The pipeline runs the same commands as the quality gates, in the same image',
          'Versions are pinned, permissions are minimal, and the file contains no secret',
        ],
        files: [file],
      },
      actor,
    );
  }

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
        if (after.state === 'FAILED') await this.repairPipeline(after, actor);
      } catch (e) {
        // Being merged or tested right now, by a job or an earlier sweep.
        if (e instanceof FactoryError && e.details.deferred === true) continue;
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

  /** The commit of the default branch, or null when it cannot be read. */
  async targetHead(projectId: string): Promise<string | null> {
    const p = await this.getProject(projectId);
    const r = await git(
      p.repositoryPath,
      ['rev-parse', '--verify', '--quiet', `refs/heads/${p.defaultBranch}^{commit}`],
      { allowFailure: true },
    ).catch(() => null);
    return r?.exitCode === 0 ? r.stdout.trim() : null;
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
      confirmedAt: await this.targetHead(projectId),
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
    const { reason, version, ...patch } = KnowledgeUpdateSchema.parse(input);
    const before = await this.store.getKnowledge(id);
    if (!before) throw new FactoryError('NOT_FOUND', `knowledge ${id} not found`);
    if (patch.body !== undefined && before.skill)
      throw new FactoryError(
        'VALIDATION_FAILED',
        'the text of a skill comes from its files: change them, raise the version and import it again',
      );
    // A lesson that was edited since it was proposed: say which text is approved.
    if (before.status === 'proposed' && patch.status === 'active' && before.version > 1 && !version)
      throw new FactoryError(
        'VALIDATION_FAILED',
        `this entry was edited: approve version ${before.version} by its number, after reading it`,
      );
    const entry = await this.store.updateKnowledge(
      id,
      {
        ...patch,
        // Whoever writes the text has just looked at it.
        ...(patch.body !== undefined ? { confirmedAt: await this.targetHead(before.projectId) } : {}),
      },
      { author: actor, reason: reason ?? null, ...(version ? { expected: version } : {}) },
    );
    await this.publishAudit(
      makeEvent('knowledge.updated', { projectId: entry.projectId, correlationId: randomUUID() }, actor, {
        knowledgeId: id,
        title: entry.title,
        version: entry.version,
        ...(reason ? { reason } : {}),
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
   * Expire the approvals nobody decided in time, so that they do not look open. The task goes to BLOCKED;
   * a retry checks and reviews it again and asks anew.
   */
  async expireApprovals(now = Date.now()): Promise<ApprovalRecord[]> {
    const out: ApprovalRecord[] = [];
    for (const a of await this.store.listApprovals({ status: 'pending' })) {
      if (Date.parse(a.expiresAt) >= now) continue;
      try {
        out.push(await this.expireApproval(a, 'approval window elapsed'));
      } catch (e) {
        // Decided at this very moment by a person: their decision stands.
        if (!(e instanceof FactoryError)) throw e;
      }
    }
    return out;
  }

  private async expireApproval(a: ApprovalRecord, why: string): Promise<ApprovalRecord> {
    const task = await this.getTask(a.taskId);
    const ids = { projectId: task.projectId, taskId: task.id, correlationId: randomUUID() };
    const steps: Array<[TaskState, TaskState, string]> =
      task.state === 'APPROVAL_PENDING'
        ? [
            ['APPROVAL_PENDING', 'REWORK_REQUIRED', `approval expired: ${why}`],
            ['REWORK_REQUIRED', 'BLOCKED', 'approval expired; retry to run the task again'],
          ]
        : [];
    const transitions = steps.map(([from, to, reason]) => ({
      taskId: task.id,
      from,
      to,
      audit: makeEvent('task.transitioned', ids, 'system', { from, to, reason }),
    }));
    const expired = await this.store.decideApproval(a.id, 'expired', 'system', why, {
      transitions,
      events: [],
    });
    for (const t of transitions) this.bus.publish(t.audit);
    return expired;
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
    // Every outcome commits the decision, the task transitions and the audit events atomically.
    const t = (
      from: TaskState,
      to: TaskState,
      who: string,
      reason: string,
      extra: Record<string, unknown> = {},
    ) => ({
      taskId: task.id,
      from,
      to,
      audit: makeEvent('task.transitioned', ids, who, { from, to, reason, ...extra }),
    });
    const commit = async (
      status: 'approved' | 'rejected',
      by: string,
      why: string | null,
      transitions: ReturnType<typeof t>[],
      events: ReturnType<typeof makeEvent>[] = [],
    ) => {
      const decided = await this.store.decideApproval(id, status, by, why, { transitions, events });
      for (const x of [...transitions.map((tr) => tr.audit), ...events]) this.bus.publish(x);
      return decided;
    };

    if (Date.parse(approval.expiresAt) < Date.now()) {
      await this.expireApproval(approval, 'approval window elapsed');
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
      const why = `branch moved from ${approval.boundSha.slice(0, 12)} to ${head ? head.slice(0, 12) : 'missing'}`;
      await this.expireApproval(approval, why);
      throw new FactoryError(
        'VALIDATION_FAILED',
        'approval no longer matches the branch head; the task is BLOCKED — retry it for a new review',
      );
    }
    if (task.state !== 'APPROVAL_PENDING')
      throw new FactoryError('INVALID_TRANSITION', `task is ${task.state}`);
    if (decision === 'approve') {
      transition(task.state, 'APPROVED', 'human approval');
      const decided = await commit(
        'approved',
        actor,
        note,
        [
          t('APPROVAL_PENDING', 'APPROVED', actor, `approved by ${actor}`, {
            approvalId: id,
            boundSha: approval.boundSha,
          }),
        ],
        [makeEvent('approval.granted', ids, actor, { approvalId: id, note })],
      );
      if (opts.merge) await this.enqueueMerge(task.id, actor);
      return decided;
    }
    return commit(
      'rejected',
      actor,
      note,
      [
        t('APPROVAL_PENDING', 'REWORK_REQUIRED', actor, `rejected by ${actor}: ${note ?? ''}`),
        t(
          'REWORK_REQUIRED',
          'BLOCKED',
          actor,
          'awaiting human direction after rejection (use retry to start a new run)',
        ),
      ],
      [makeEvent('approval.rejected', ids, actor, { approvalId: id, note })],
    );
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
