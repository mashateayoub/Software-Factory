import { reportMarkdown } from '@factory/domain';
import { readFile } from 'node:fs/promises';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Sse,
  type MessageEvent,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { z } from 'zod';
import {
  FactoryError,
  OperationalPlanApprovalSchema,
  ReleaseApprovalSchema,
  ReleaseCreateSchema,
  ReleaseUpdateSchema,
  TaskStateSchema,
} from '@factory/contracts';
import { mergedResults } from '@factory/domain';
import type { EventBus, FactoryService } from '@factory/orchestration';
import { actorOf } from './http.js';
import { BUS, CONTAINER, SERVICE } from './tokens.js';
import type { Container } from './container.js';
import { FACTORY_VERSION } from './version.js';
import { openApiDocument } from './openapi.js';

type H = Record<string, string | string[] | undefined>;
const NoteSchema = z.object({ note: z.string().max(2000).nullish() }).default({});
const RunSchema = z.object({ wait: z.boolean().default(false) }).default({ wait: false });
const ApproveSchema = z
  .object({ note: z.string().max(2000).nullish(), merge: z.boolean().default(false) })
  .default({ merge: false });

const Days = z.coerce.number().int().min(1).max(3650).optional();
const CleanupLimitsSchema = z.object({ workspaceDays: Days, artifactDays: Days });
const given = (l: z.infer<typeof CleanupLimitsSchema>) => ({
  ...(l.workspaceDays ? { workspaceDays: l.workspaceDays } : {}),
  ...(l.artifactDays ? { artifactDays: l.artifactDays } : {}),
});

@Controller()
export class SystemController {
  constructor(@Inject(CONTAINER) private readonly c: Container) {}

  @Get('health')
  async health() {
    let database: 'ok' | 'unavailable' | 'in-memory' = 'in-memory';
    if (this.c.prisma)
      database = await this.c.prisma.$queryRaw`SELECT 1`.then(
        () => 'ok' as const,
        () => 'unavailable' as const,
      );
    return {
      status: database === 'unavailable' ? 'degraded' : 'ok',
      database,
      worker: this.c.worker.owner,
      version: FACTORY_VERSION,
      time: new Date().toISOString(),
    };
  }

  /** Disk use of workspaces and logs. */
  @Get('housekeeping')
  usage() {
    return this.c.housekeeping.usage();
  }
  /** What a cleanup would remove; changes nothing. */
  @Get('housekeeping/plan')
  plan(@Query() query: unknown) {
    return this.c.housekeeping.plan(given(CleanupLimitsSchema.parse(query)));
  }
  /** Carry out exactly the plan whose token is given. */
  @Post('housekeeping/clean')
  clean(@Body() body: unknown, @Headers() h: H) {
    const input = CleanupLimitsSchema.extend({ token: z.string().min(1) }).parse(body);
    return this.c.housekeeping.clean({ ...given(input), token: input.token }, actorOf(h));
  }

  @Get('openapi.json')
  openapi() {
    return openApiDocument();
  }

  @Get('docs')
  docs() {
    return openApiDocument();
  }
}

@Controller('providers')
export class ProvidersController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  @Get('status')
  status(@Query('refresh') refresh?: string) {
    return this.svc.providerStatus(refresh === '1' || refresh === 'true');
  }
}

@Controller('settings')
export class SettingsController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  /** Model and effort: saved, from the environment, and in effect. */
  @Get('models')
  models() {
    return this.svc.getModelSettings();
  }
  /** Replace the saved model settings (`version` from the last read; 409 if it changed since). */
  @Put('models')
  updateModels(@Body() body: unknown, @Headers() h: H) {
    return this.svc.updateModelSettings(body, actorOf(h));
  }
}

/** A project, and in words what tests the result of its merges. */
const projectView = (p: Awaited<ReturnType<FactoryService['getProject']>>) => ({
  ...p,
  mergedResults: mergedResults(p),
});

@Controller('projects')
export class ProjectsController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  @Post()
  create(@Body() body: unknown, @Headers() h: H) {
    return this.svc.createProject(body, actorOf(h));
  }
  @Get()
  async list() {
    return (await this.svc.listProjects()).map(projectView);
  }
  @Get(':id')
  async get(@Param('id') id: string) {
    return projectView(await this.svc.getProject(id));
  }
  /** Change scheduling (auto-run) or budget. */
  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.updateProject(id, body, actorOf(h));
  }
  /** Put a project away (or take it back): hidden and closed for new work, nothing is deleted. */
  @Post(':id/archive')
  archive(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    const { archived } = z.object({ archived: z.boolean().default(true) }).parse(body ?? {});
    return this.svc.archiveProject(id, archived, actorOf(h));
  }
  /** Reported provider usage against the project budget. */
  @Get(':id/usage')
  usage(@Param('id') id: string) {
    return this.svc.projectUsage(id);
  }
  /** What the project took to build: usage, repairs, findings and every decision of a person. */
  @Get(':id/report')
  report(@Param('id') id: string) {
    return this.svc.projectReport(id);
  }
  /** Project knowledge (conventions, decisions, skills, lessons). */
  /** Propose a CI pipeline made from the project's gates; it is reviewed and approved like any change. */
  @Post(':id/pipeline')
  pipeline(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.proposePipeline(id, actorOf(h), body);
  }
  /** Scanner findings a person decided to live with, each until its date. */
  @Get(':id/accepted-findings')
  acceptedFindings(@Param('id') id: string) {
    return this.svc.listAcceptedFindings(id);
  }
  @Post(':id/accepted-findings')
  acceptFinding(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.acceptFinding(id, actorOf(h), body);
  }
  @Delete(':id/accepted-findings/:finding')
  async withdrawFinding(@Param('id') id: string, @Param('finding') finding: string, @Headers() h: H) {
    await this.svc.withdrawAcceptedFinding(id, finding, actorOf(h));
    return { withdrawn: finding };
  }
  /** Kinds of test this project seems to need; a person confirms them in the quality policy. */
  @Get(':id/test-proposal')
  testProposal(@Param('id') id: string) {
    return this.svc.proposeTests(id);
  }
  /** From a commit or a file to the requirement it exists for. */
  @Get(':id/trace')
  trace(@Param('id') id: string, @Query('commit') commit?: string, @Query('path') path?: string) {
    return this.svc.traceSource(id, { ...(commit ? { commit } : {}), ...(path ? { path } : {}) });
  }
  @Get(':id/knowledge')
  knowledge(@Param('id') id: string, @Query('status') status?: string, @Query('kind') kind?: string) {
    return this.svc.listKnowledge(id, { ...(status ? { status } : {}), ...(kind ? { kind } : {}) });
  }
  @Post(':id/knowledge')
  addKnowledge(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.createKnowledge(id, body, actorOf(h));
  }
  /** Create several tasks with dependencies at once (cycle-checked, all-or-nothing validation). */
  @Post(':id/task-graph')
  taskGraph(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.createTaskGraph(id, body, actorOf(h));
  }
}

@Controller('tasks')
export class TasksController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  @Post()
  create(@Body() body: unknown, @Headers() h: H) {
    return this.svc.createTask(body, actorOf(h));
  }
  @Get()
  list(@Query('projectId') projectId?: string, @Query('state') state?: string) {
    return this.svc.listTasks({
      ...(projectId ? { projectId } : {}),
      ...(state ? { state: TaskStateSchema.parse(state) } : {}),
    });
  }
  @Get(':id')
  detail(@Param('id') id: string) {
    return this.svc.taskDetail(id);
  }
  /** The knowledge and history an execution of this task would be given (default mode: implement). */
  @Get(':id/context')
  context(@Param('id') id: string, @Query('mode') mode?: string) {
    return this.svc.contextPreview(id, mode ?? 'implement');
  }
  /** The task branch against its baseline (unified patch + per-file line counts). */
  @Get(':id/diff')
  diff(@Param('id') id: string) {
    return this.svc.taskDiff(id);
  }
  /** Enqueue a durable run; with {"wait": true} run in this request and return the final task. */
  @Post(':id/run')
  async run(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    const { wait } = RunSchema.parse(body ?? {});
    if (wait) return { task: await this.svc.runNow(id), job: null };
    return { task: await this.svc.getTask(id), job: await this.svc.enqueueRun(id, actorOf(h)) };
  }
  /** Merge an APPROVED task: enqueued as a durable job, or with {"wait": true} merged in this request. */
  @Post(':id/merge')
  async merge(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    const { wait } = RunSchema.parse(body ?? {});
    if (wait) return { task: await this.svc.mergeNow(id, actorOf(h)), job: null };
    return { task: await this.svc.getTask(id), job: await this.svc.enqueueMerge(id, actorOf(h)) };
  }
  @Post(':id/cancel')
  cancel(@Param('id') id: string, @Headers() h: H) {
    return this.svc.cancelTask(id, actorOf(h));
  }
  @Put(':id/operational-plan')
  attachPlan(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.attachOperationalPlan(id, actorOf(h), body);
  }
  @Post(':id/operational-plan/approve')
  approvePlan(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.approveOperationalPlan(id, actorOf(h), OperationalPlanApprovalSchema.parse(body).plan);
  }
  @Put(':id/planning')
  planning(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.setPlanning(id, actorOf(h), body);
  }
  @Put(':id/criterion')
  criterion(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.setCriterion(id, actorOf(h), body);
  }
  /** Accept tests this change removed, skipped or weakened. */
  @Post(':id/accept-tests')
  acceptTests(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.acceptWeakenedTests(id, actorOf(h), body);
  }
  @Post(':id/retry')
  retry(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    const { note } = NoteSchema.parse(body ?? {});
    return this.svc.retryTask(id, actorOf(h), note);
  }
}

@Controller('executions')
export class ExecutionsController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  @Get(':id')
  async get(@Param('id') id: string) {
    const e = await this.svc.getExecution(id);
    if (!e) throw new FactoryError('NOT_FOUND', `execution ${id} not found`);
    return e;
  }
  /** Normalized, redacted provider events for one execution (from the artifact store). */
  @Get(':id/events')
  async events(@Param('id') id: string) {
    const e = await this.svc.getExecution(id);
    if (!e?.eventsArtifact) throw new FactoryError('NOT_FOUND', `no events for execution ${id}`);
    const raw = await readFile(e.eventsArtifact, 'utf8').catch(() => '');
    return raw
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as unknown);
  }
}

@Controller('specifications')
export class SpecificationsController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  /** Start specification work for an idea; agents run as a durable job. */
  @Post()
  create(@Body() body: unknown, @Headers() h: H) {
    return this.svc.createSpecification(body, actorOf(h));
  }
  @Get()
  list(@Query('projectId') projectId?: string, @Query('state') state?: string) {
    return this.svc.listSpecifications({ ...(projectId ? { projectId } : {}), ...(state ? { state } : {}) });
  }
  @Get(':id')
  get(@Param('id') id: string) {
    return this.svc.specificationDetail(id);
  }
  /** Diagrams, OpenAPI and the whole design as Markdown, generated from the design. */
  @Get(':id/design')
  design(@Param('id') id: string) {
    return this.svc.designDocument(id);
  }
  /** Requirement → task → tests → review → approval → commit. */
  @Get(':id/trace')
  trace(@Param('id') id: string) {
    return this.svc.traceSpecification(id);
  }
  /** Save a person's edited version while the specification waits for approval. */
  @Put(':id/edit')
  edit(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.editSpecification(id, actorOf(h), body);
  }
  /** Ask the analyst to check the edited version. */
  @Post(':id/check')
  check(@Param('id') id: string, @Headers() h: H) {
    return this.svc.checkSpecification(id, actorOf(h));
  }
  /** Human approval: creates the traced tasks and activates the decisions. */
  @Post(':id/approve')
  approve(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.approveSpecification(id, actorOf(h), body ?? {});
  }
  @Post(':id/reject')
  reject(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.rejectSpecification(id, actorOf(h), body ?? {});
  }
  /** New run of a failed, rejected or cancelled specification; `note` is passed to the agents as feedback. */
  @Post(':id/rerun')
  rerun(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.rerunSpecification(id, actorOf(h), body ?? {});
  }
  /** Try again now instead of waiting until a usage limit ends. */
  @Post(':id/continue')
  continue(@Param('id') id: string, @Headers() h: H) {
    return this.svc.continueSpecification(id, actorOf(h));
  }
  @Post(':id/cancel')
  cancel(@Param('id') id: string, @Headers() h: H) {
    return this.svc.cancelSpecification(id, actorOf(h));
  }
}

/** Releases and staging deployments. Nothing here reaches production (ADR 0023). */
@Controller()
export class DeliveryController {
  constructor(@Inject(CONTAINER) private readonly c: Container) {}
  @Get('projects/:id/releases')
  releases(@Param('id') id: string) {
    return this.c.store.listReleases(id);
  }
  @Post('projects/:id/releases')
  create(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.delivery.create(id, actorOf(h), ReleaseCreateSchema.parse(body ?? {}).version);
  }
  @Get('releases/:id')
  release(@Param('id') id: string) {
    return this.c.delivery.get(id);
  }
  @Get('releases/:id/sbom')
  async sbom(@Param('id') id: string) {
    return JSON.parse(await this.c.delivery.sbom(id)) as unknown;
  }
  @Patch('releases/:id')
  edit(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.delivery.edit(id, actorOf(h), ReleaseUpdateSchema.parse(body));
  }
  @Post('releases/:id/approve')
  approve(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.delivery.approve(id, actorOf(h), ReleaseApprovalSchema.parse(body).seen);
  }
  @Post('releases/:id/reject')
  reject(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.delivery.reject(id, actorOf(h), NoteSchema.parse(body ?? {}).note ?? null);
  }
  @Get('projects/:id/deployments')
  deployments(@Param('id') id: string) {
    return this.c.store.listDeployments(id);
  }
  @Post('releases/:id/deployments')
  deploy(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    const { environment } = z.object({ environment: z.string().min(1) }).parse(body);
    return this.c.delivery.requestDeployment(id, environment, actorOf(h));
  }
  @Post('deployments/:id/approve')
  approveDeployment(@Param('id') id: string, @Headers() h: H) {
    return this.c.delivery.decideDeployment(id, 'approve', actorOf(h), null);
  }
  @Post('deployments/:id/reject')
  rejectDeployment(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    const { note } = NoteSchema.parse(body ?? {});
    return this.c.delivery.decideDeployment(id, 'reject', actorOf(h), note ?? null);
  }
}

/** Project memory: history, review, deletion, skills and instruction files (ADR 0025). */
@Controller()
export class MemoryController {
  constructor(@Inject(CONTAINER) private readonly c: Container) {}
  @Get('knowledge/:id/versions')
  versions(@Param('id') id: string) {
    return this.c.memory.versions(id);
  }
  @Post('knowledge/:id/confirm')
  confirm(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    const input = z.object({ reviewAt: z.iso.datetime().nullish() }).parse(body ?? {});
    return this.c.memory.confirm(id, actorOf(h), { reviewAt: input.reviewAt ?? null });
  }
  @Delete('knowledge/:id')
  remove(@Param('id') id: string, @Headers() h: H) {
    return this.c.memory.remove(id, actorOf(h));
  }
  @Get('projects/:id/knowledge-review')
  review(@Param('id') id: string) {
    return this.c.memory.review(id);
  }
  @Get('executions/:id/knowledge')
  given(@Param('id') id: string) {
    return this.c.memory.givenTo(id);
  }
  @Get('projects/:id/skills')
  skills(@Param('id') id: string) {
    return this.c.memory.skills(id);
  }
  @Post('projects/:id/skills')
  importSkill(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.memory.importSkill(id, body, actorOf(h));
  }
  @Get('projects/:id/instructions')
  instructions(@Param('id') id: string) {
    return this.c.memory.instructions(id);
  }
  @Post('projects/:id/instructions')
  proposeInstructions(@Param('id') id: string, @Headers() h: H) {
    return this.c.memory.proposeInstructions(id, actorOf(h));
  }
}

/** Repositories before they are projects (ADR 0024). */
@Controller('repositories')
export class RepositoriesController {
  constructor(@Inject(CONTAINER) private readonly c: Container) {}
  /** Reads the last commit; changes nothing. */
  @Post('inspect')
  inspect(@Body() body: unknown) {
    return this.c.intake.inspect(body);
  }
  @Post()
  create(@Body() body: unknown, @Headers() h: H) {
    return this.c.intake.createRepository(body, actorOf(h));
  }
}

/** Looking after existing software (ADR 0024). Scans and look-ups read; `start` makes a task. */
@Controller('projects/:id')
export class MaintenanceController {
  constructor(@Inject(CONTAINER) private readonly c: Container) {}
  @Get('dependencies/outdated')
  outdated(@Param('id') id: string) {
    return this.c.maintenance.outdated(id);
  }
  @Post('scan')
  scan(@Param('id') id: string) {
    return this.c.maintenance.scan(id);
  }
  @Post('maintenance')
  start(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.maintenance.start(id, body, actorOf(h));
  }
}

@Controller('prompts')
export class PromptsController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  @Get()
  list() {
    return this.svc.listPrompts();
  }
  @Get(':template')
  get(@Param('template') template: string, @Query('version') version?: string) {
    return this.svc.getPrompt(
      template,
      version === undefined ? undefined : z.coerce.number().int().positive().parse(version),
    );
  }
}

@Controller('roles')
export class RolesController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  @Get()
  list() {
    return this.svc.listRoles();
  }
}

@Controller('knowledge')
export class KnowledgeController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  /** Edit, approve (proposed → active) or archive an entry. */
  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.updateKnowledge(id, body, actorOf(h));
  }
}

@Controller('pull-requests')
export class PullRequestsController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  /** Advance tasks waiting on a pull request that was merged or closed on the host. */
  @Post('sync')
  sync(@Headers() h: H) {
    return this.svc.syncPullRequests(actorOf(h));
  }
}

@Controller('approvals')
export class ApprovalsController {
  constructor(@Inject(SERVICE) private readonly svc: FactoryService) {}
  @Get()
  list(@Query('status') status?: string, @Query('taskId') taskId?: string) {
    const s = status ? z.enum(['pending', 'approved', 'rejected', 'expired']).parse(status) : undefined;
    return this.svc.listApprovals({ ...(s ? { status: s } : {}), ...(taskId ? { taskId } : {}) });
  }
  @Post(':id/approve')
  approve(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    const { note, merge } = ApproveSchema.parse(body ?? {});
    return this.svc.decideApproval(id, 'approve', actorOf(h), note ?? null, { merge });
  }
  @Post(':id/reject')
  reject(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.svc.decideApproval(id, 'reject', actorOf(h), NoteSchema.parse(body ?? {}).note ?? null);
  }
}

@Controller()
export class EventsController {
  constructor(
    @Inject(SERVICE) private readonly svc: FactoryService,
    @Inject(BUS) private readonly bus: EventBus,
  ) {}

  @Get('audit')
  audit(
    @Query('taskId') taskId?: string,
    @Query('projectId') projectId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.audit({
      ...(taskId ? { taskId } : {}),
      ...(projectId ? { projectId } : {}),
      limit: Math.min(Number(limit) || 200, 2000),
    });
  }

  /** Live event stream (SSE), optionally filtered by task or project. */
  @Sse('events')
  events(@Query('taskId') taskId?: string, @Query('projectId') projectId?: string): Observable<MessageEvent> {
    return new Observable<MessageEvent>((sub) =>
      this.bus.subscribe((e) => {
        if ((taskId && e.taskId !== taskId) || (projectId && e.projectId !== projectId)) return;
        sub.next({ data: e, type: e.type, id: e.id });
      }),
    );
  }
}

/** Benchmark datasets and evaluation runs (Milestone 9). */
@Controller('evaluations')
export class EvaluationsController {
  constructor(@Inject(CONTAINER) private readonly c: Container) {}
  @Get('datasets')
  datasets() {
    return this.c.evaluations.datasets();
  }
  @Get('datasets/:name/:version')
  dataset(@Param('name') name: string, @Param('version') version: string) {
    return this.c.evaluations.dataset(name, version);
  }
  /** One case per request, because its checks run in containers and take a while. */
  @Post('datasets/:name/:version/cases/:id/validate')
  validate(@Param('name') name: string, @Param('version') version: string, @Param('id') id: string) {
    return this.c.evaluations.validate(name, version, id);
  }
  /** A private dataset from a finished task, kept only if its tests tell the change from the baseline. */
  @Post('replay/:taskId')
  replay(@Param('taskId') taskId: string) {
    return this.c.replay(taskId);
  }
  /** What a run would be likely to use. Nothing is started. */
  @Post('estimate')
  estimate(@Body() body: unknown) {
    return this.c.benchmarks.estimate(body);
  }
  /** Uses quota unless every variant is the mock. Refused without a complete budget. */
  @Post('runs')
  start(@Body() body: unknown, @Headers() h: H) {
    return this.c.benchmarks.start(body, actorOf(h));
  }
  @Get('runs')
  runs() {
    return this.c.benchmarks.list();
  }
  @Get('runs/:id')
  run(@Param('id') id: string) {
    return this.c.benchmarks.get(id);
  }
  @Post('runs/:id/cancel')
  cancel(@Param('id') id: string, @Headers() h: H) {
    return this.c.benchmarks.cancel(id, actorOf(h));
  }
  @Get('runs/:id/report')
  async report(@Param('id') id: string, @Query('format') format?: string) {
    const report = await this.c.benchmarks.report(id);
    return format === 'markdown' ? { markdown: reportMarkdown(report) } : report;
  }
}

/** Outcome metrics and why tasks failed (ADR 0030). */
@Controller()
export class InsightsController {
  constructor(@Inject(CONTAINER) private readonly c: Container) {}
  @Get('metrics/outcomes')
  outcomes(@Query() query: unknown) {
    return this.c.insights.outcomes(query);
  }
  /** The tasks behind one value, for the same filter. */
  @Get('metrics/outcomes/:metric/tasks')
  outcomeTasks(@Param('metric') metric: string, @Query() query: unknown) {
    return this.c.insights.outcomeTasks(metric, query);
  }
  @Get('patterns')
  patterns(@Query('project') project?: string) {
    return this.c.insights.patterns(project);
  }
  @Post('patterns/analyze')
  analyzePatterns(@Body() body: unknown, @Headers() h: H) {
    return this.c.insights.analyzePatterns(body, actorOf(h));
  }
  @Post('patterns/:id/dismiss')
  dismissPattern(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.insights.dismissPattern(id, body, actorOf(h));
  }
  @Get('improvements')
  improvements() {
    return this.c.improvements.list();
  }
  @Post('improvements')
  propose(@Body() body: unknown, @Headers() h: H) {
    return this.c.improvements.create(body, actorOf(h));
  }
  /** One agent drafts a proposal for a pattern. Uses quota; the draft is labelled as the agent's. */
  @Post('improvements/draft')
  draftProposal(@Body() body: unknown, @Headers() h: H) {
    return this.c.improvements.draft(body, actorOf(h));
  }
  @Get('improvements/:id')
  improvement(@Param('id') id: string) {
    return this.c.improvements.show(id);
  }
  @Patch('improvements/:id')
  editProposal(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.improvements.edit(id, body, actorOf(h));
  }
  @Post('improvements/:id/reject')
  rejectProposal(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.improvements.reject(id, body, actorOf(h));
  }
  /** The experiments of a proposal with what each one shows (#26). */
  @Get('improvements/:id/experiments')
  experiments(@Param('id') id: string) {
    return this.c.experiments.list(id);
  }
  /** Runs baseline and candidate on the benchmark. Uses quota, within the budget given. */
  @Post('improvements/:id/experiments')
  startExperiment(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.experiments.start(id, body, actorOf(h));
  }
  @Post('improvements/:id/approve')
  approveProposal(@Param('id') id: string, @Headers() h: H) {
    return this.c.experiments.approve(id, actorOf(h));
  }
  @Post('improvements/:id/promote')
  promoteProposal(@Param('id') id: string, @Headers() h: H) {
    return this.c.experiments.promote(id, actorOf(h));
  }
  @Get('tasks/:id/causes')
  causes(@Param('id') id: string) {
    return this.c.insights.causes(id);
  }
  @Post('tasks/:id/causes')
  correct(@Param('id') id: string, @Body() body: unknown, @Headers() h: H) {
    return this.c.insights.correctCause(id, body, actorOf(h));
  }
  /** Ask an agent about the items no rule covers. Uses quota; its answers are marked as suggestions. */
  @Post('tasks/:id/causes/suggest')
  suggest(@Param('id') id: string, @Headers() h: H) {
    return this.c.insights.suggestCauses(id, actorOf(h));
  }
}

export const CONTROLLERS = [
  SystemController,
  ProvidersController,
  SettingsController,
  ProjectsController,
  TasksController,
  ExecutionsController,
  ApprovalsController,
  PullRequestsController,
  KnowledgeController,
  SpecificationsController,
  RolesController,
  PromptsController,
  DeliveryController,
  MaintenanceController,
  RepositoriesController,
  MemoryController,
  EventsController,
  EvaluationsController,
  InsightsController,
];
