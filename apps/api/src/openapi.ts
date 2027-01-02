import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  AgentExecutionResultSchema,
  FactoryEventSchema,
  ProjectCreateSchema,
  ProjectUpdateSchema,
  ModelSettingsSchema,
  AcceptFindingInputSchema,
  KnowledgeCreateSchema,
  KnowledgeUpdateSchema,
  TaskGraphCreateSchema,
  ProviderCapabilitiesSchema,
  ProviderHealthSchema,
  ReviewResultSchema,
  InspectRepositorySchema,
  MaintenanceInputSchema,
  OperationalPlanApprovalSchema,
  OperationalPlanInputSchema,
  ReleaseApprovalSchema,
  ReleaseCreateSchema,
  ReleaseUpdateSchema,
  RepositoryCreateSchema,
  SkillImportSchema,
  ArchitectureDesignSchema,
  ProductSpecSchema,
  RequirementsAnalysisSchema,
  SpecificationApprovalSchema,
  SpecificationCreateSchema,
  SpecificationEditInputSchema,
  SpecificationStateSchema,
  TaskCreateSchema,
  TaskCriterionSchema,
  TaskPlanningSchema,
  TaskStateSchema,
  CauseCorrectionSchema,
  EvaluationRunRequestSchema,
  MetricFilterSchema,
  MetricIdSchema,
  MetricTasksSchema,
  OutcomeQuerySchema,
  PatternAnalysisSchema,
  PatternDismissSchema,
  PatternSchema,
  ExperimentStartSchema,
  PromotionSchema,
  ProposalCreateSchema,
  ProposalDraftRequestSchema,
  ProposalEditSchema,
  ProposalRejectSchema,
  ProposalSchema,
  OutcomeReportSchema,
  TaskCausesSchema,
} from '@factory/contracts';

let cached: unknown;

/** OpenAPI 3.1 document generated from the same Zod contracts the API validates with. */
export function openApiDocument() {
  if (cached) return cached;
  const r = new OpenAPIRegistry();
  // Zod 4 native metadata names the components (no prototype patching needed).
  const ProjectCreate = ProjectCreateSchema.meta({ id: 'ProjectCreate' });
  const TaskCreate = TaskCreateSchema.meta({ id: 'TaskCreate' });
  const TaskState = TaskStateSchema.meta({ id: 'TaskState' });
  const Review = ReviewResultSchema.meta({ id: 'ReviewResult' });
  const ExecResult = AgentExecutionResultSchema.meta({ id: 'AgentExecutionResult' });
  const Event = FactoryEventSchema.meta({ id: 'FactoryEvent' });
  const ProviderStatus = z.array(
    z.object({
      health: ProviderHealthSchema.meta({ id: 'ProviderHealth' }),
      capabilities: ProviderCapabilitiesSchema.meta({ id: 'ProviderCapabilities' }).nullable(),
    }),
  );
  const Note = z.object({ note: z.string().nullish() });
  const ok = { 200: { description: 'OK' } };
  const returns = (schema: z.ZodType, description = 'OK') => ({
    200: { description, content: { 'application/json': { schema } } },
  });
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const id = z.object({ id: z.string() });
  r.registerPath({ method: 'get', path: '/health', responses: ok });
  r.registerPath({
    method: 'get',
    path: '/providers/status',
    request: { query: z.object({ refresh: z.string().optional() }) },
    responses: returns(ProviderStatus),
  });
  r.registerPath({
    method: 'post',
    path: '/projects',
    request: { body: json(ProjectCreate) },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/settings/models',
    description: 'Model and effort per provider and mode: saved, from the environment, and in effect',
    responses: ok,
  });
  r.registerPath({
    method: 'put',
    path: '/settings/models',
    description:
      'Replace the saved model settings; `version` is the one last read (409 if someone saved since). Applies to the next execution.',
    request: {
      body: json(
        z
          .object({ settings: ModelSettingsSchema, version: z.number().int().min(0) })
          .meta({ id: 'ModelSettingsUpdate' }),
      ),
    },
    responses: ok,
  });
  r.registerPath({ method: 'get', path: '/projects', responses: ok });
  r.registerPath({ method: 'get', path: '/projects/{id}', request: { params: id }, responses: ok });
  r.registerPath({
    method: 'patch',
    path: '/projects/{id}',
    description: 'Change scheduling (auto-run), budget, gate sandbox or security scans',
    request: { params: id, body: json(ProjectUpdateSchema.meta({ id: 'ProjectUpdate' })) },
    responses: ok,
  });
  r.registerPath({ method: 'get', path: '/projects/{id}/usage', request: { params: id }, responses: ok });
  r.registerPath({
    method: 'get',
    path: '/projects/{id}/report',
    description: 'Execution report: usage, tasks, repairs, findings, releases and every decision of a person',
    request: { params: id },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/projects/{id}/knowledge',
    request: { params: id, query: z.object({ status: z.string().optional(), kind: z.string().optional() }) },
    responses: ok,
  });
  r.registerPath({
    method: 'post',
    path: '/projects/{id}/knowledge',
    description: 'Add a convention, decision, skill or lesson (active immediately)',
    request: { params: id, body: json(KnowledgeCreateSchema.meta({ id: 'KnowledgeCreate' })) },
    responses: ok,
  });
  r.registerPath({
    method: 'patch',
    path: '/knowledge/{id}',
    description: 'Edit, approve (status: active) or archive a knowledge entry',
    request: { params: id, body: json(KnowledgeUpdateSchema.meta({ id: 'KnowledgeUpdate' })) },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/tasks/{id}/context',
    description: 'The knowledge and history an execution of this task would be given',
    request: { params: id, query: z.object({ mode: z.string().optional() }) },
    responses: ok,
  });
  r.registerPath({
    method: 'post',
    path: '/projects/{id}/task-graph',
    description: 'Create tasks with dependencies at once; cycles are rejected before anything is created',
    request: { params: id, body: json(TaskGraphCreateSchema.meta({ id: 'TaskGraphCreate' })) },
    responses: ok,
  });
  r.registerPath({ method: 'post', path: '/tasks', request: { body: json(TaskCreate) }, responses: ok });
  r.registerPath({
    method: 'get',
    path: '/tasks',
    request: { query: z.object({ projectId: z.string().optional(), state: TaskState.optional() }) },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/tasks/{id}',
    request: { params: id },
    responses: returns(
      z
        .object({
          task: z.object({ id: z.string(), state: TaskState }).passthrough(),
          reviews: z.array(z.object({ review: Review }).passthrough()),
        })
        .passthrough(),
    ),
  });
  r.registerPath({
    method: 'post',
    path: '/tasks/{id}/run',
    request: { params: id, body: json(z.object({ wait: z.boolean().optional() })) },
    responses: ok,
  });
  r.registerPath({
    method: 'post',
    path: '/tasks/{id}/merge',
    description: 'Merge an APPROVED task into the default branch (durable job, or {"wait": true})',
    request: { params: id, body: json(z.object({ wait: z.boolean().optional() })) },
    responses: ok,
  });
  r.registerPath({ method: 'post', path: '/tasks/{id}/cancel', request: { params: id }, responses: ok });
  r.registerPath({
    method: 'post',
    path: '/tasks/{id}/retry',
    request: { params: id, body: json(Note) },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/executions/{id}',
    request: { params: id },
    responses: returns(z.object({ id: z.string(), result: ExecResult.nullable() }).passthrough()),
  });
  r.registerPath({ method: 'get', path: '/executions/{id}/events', request: { params: id }, responses: ok });
  r.registerPath({
    method: 'post',
    path: '/pull-requests/sync',
    description: 'Advance tasks whose pull request was merged or closed on the code host',
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/approvals',
    request: { query: z.object({ status: z.string().optional(), taskId: z.string().optional() }) },
    responses: ok,
  });
  r.registerPath({
    method: 'post',
    path: '/approvals/{id}/approve',
    request: {
      params: id,
      body: json(z.object({ note: z.string().nullish(), merge: z.boolean().optional() })),
    },
    responses: ok,
  });
  r.registerPath({
    method: 'post',
    path: '/approvals/{id}/reject',
    request: { params: id, body: json(Note) },
    responses: ok,
  });
  const SpecCreate = SpecificationCreateSchema.meta({ id: 'SpecificationCreate' });
  const SpecDetail = z
    .object({
      specification: z.object({ id: z.string(), key: z.string(), state: SpecificationStateSchema }).loose(),
      product: ProductSpecSchema.meta({ id: 'ProductSpec' }).nullable(),
      analysis: RequirementsAnalysisSchema.meta({ id: 'RequirementsAnalysis' }).nullable(),
      design: ArchitectureDesignSchema.meta({ id: 'ArchitectureDesign' }).nullable(),
      issues: z.array(z.object({ code: z.string(), message: z.string() })),
    })
    .meta({ id: 'SpecificationDetail' });
  r.registerPath({
    method: 'post',
    path: '/specifications',
    description: 'Start specification work for an idea; agents run as a durable job',
    request: { body: json(SpecCreate) },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/specifications',
    request: {
      query: z.object({ projectId: z.string().optional(), state: SpecificationStateSchema.optional() }),
    },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/specifications/{id}',
    request: { params: id },
    responses: returns(SpecDetail),
  });
  r.registerPath({
    method: 'post',
    path: '/specifications/{id}/approve',
    description:
      'Human approval: creates the traced tasks and activates the decisions. Once edited, `revision` must name the current edit.',
    request: {
      params: id,
      body: json(SpecificationApprovalSchema.meta({ id: 'SpecificationApproval' })),
    },
    responses: ok,
  });
  r.registerPath({
    method: 'put',
    path: '/specifications/{id}/edit',
    description:
      'Save an edited version while the specification waits for approval. `revision` is the one it starts from; an older one is refused (409). Validation issues are returned and block approval.',
    request: {
      params: id,
      body: json(SpecificationEditInputSchema.meta({ id: 'SpecificationEdit' })),
    },
    responses: returns(SpecDetail),
  });
  for (const [verb, description] of [
    ['reject', 'Reject the specification'],
    ['rerun', 'Run again; the note is passed to the agents as feedback'],
    ['cancel', 'Cancel a drafting or pending specification'],
    ['check', 'Ask the analyst to check the edited version'],
    ['continue', 'Try again now instead of waiting until a usage limit ends'],
  ] as const)
    r.registerPath({
      method: 'post',
      path: `/specifications/{id}/${verb}`,
      description,
      request: { params: id, body: json(Note) },
      responses: ok,
    });
  const Given = z.object({}).catchall(z.unknown());
  const more: Array<
    [method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, description: string, body?: z.ZodType]
  > = [
    ['get', '/tasks/{id}/diff', "The task's change against the commit it started from"],
    [
      'put',
      '/tasks/{id}/operational-plan',
      'Attach steps, rollback and verification',
      OperationalPlanInputSchema,
    ],
    [
      'post',
      '/tasks/{id}/operational-plan/approve',
      'Approve the plan with this id',
      OperationalPlanApprovalSchema,
    ],
    ['put', '/tasks/{id}/planning', 'Choose how a task is planned, before it runs', TaskPlanningSchema],
    [
      'put',
      '/tasks/{id}/criterion',
      'Say whether a person or the gates and the reviewer check a criterion',
      TaskCriterionSchema,
    ],
    ['post', '/tasks/{id}/accept-tests', 'Accept the named weakened tests, with a reason', Given],
    ['get', '/projects/{id}/accepted-findings', 'Scanner findings a person accepted, each until its date'],
    [
      'post',
      '/projects/{id}/accepted-findings',
      'Accept one finding of a task or a release, with a reason and a last day',
      AcceptFindingInputSchema,
    ],
    ['delete', '/projects/{id}/accepted-findings/{finding}', 'Let an accepted finding count again'],
    ['get', '/specifications/{id}/design', 'Diagrams, OpenAPI and the whole design as Markdown'],
    [
      'get',
      '/specifications/{id}/trace',
      'From each requirement to tasks, tests, review, approval and commit',
    ],
    ['get', '/projects/{id}/trace', 'From a commit or a file to the requirement it exists for'],
    ['get', '/projects/{id}/test-proposal', 'The kinds of test the project seems to need'],
    ['post', '/projects/{id}/pipeline', 'Propose a CI pipeline made from the gates, as a task', Given],
    ['post', '/projects/{id}/archive', 'Put a project away, or take it back', Given],
    ['get', '/projects/{id}/releases', 'Releases of a project'],
    ['post', '/projects/{id}/releases', 'Prepare a release', ReleaseCreateSchema],
    ['get', '/releases/{id}', 'One release with its evidence'],
    ['get', '/releases/{id}/sbom', 'CycloneDX bill of materials'],
    ['patch', '/releases/{id}', 'Change the notes before approval', ReleaseUpdateSchema],
    ['post', '/releases/{id}/approve', 'Approve and tag the release as it was read', ReleaseApprovalSchema],
    ['post', '/releases/{id}/reject', 'Reject a release', Note],
    ['post', '/releases/{id}/deployments', 'Ask for a deployment to an environment', Given],
    ['get', '/projects/{id}/deployments', 'Deployments of a project'],
    ['post', '/deployments/{id}/approve', 'Approve a deployment; it starts'],
    ['post', '/deployments/{id}/reject', 'Reject a deployment', Note],
    [
      'get',
      '/projects/{id}/dependencies/outdated',
      'Newer versions of direct dependencies (asks registry.npmjs.org)',
    ],
    ['post', '/projects/{id}/scan', 'Scan the default branch (package names go to api.osv.dev)'],
    [
      'post',
      '/projects/{id}/maintenance',
      'Start a maintenance workflow; creates a task',
      MaintenanceInputSchema,
    ],
    [
      'post',
      '/repositories/inspect',
      'Describe an existing repository; changes nothing',
      InspectRepositorySchema,
    ],
    [
      'post',
      '/repositories',
      'Create a repository with a baseline that passes its checks',
      RepositoryCreateSchema,
    ],
    ['get', '/projects/{id}/knowledge-review', 'Entries that may be outdated, with the reasons'],
    ['get', '/knowledge/{id}/versions', 'Every version of an entry, newest first'],
    ['post', '/knowledge/{id}/confirm', 'Say that an entry is still right', Given],
    ['delete', '/knowledge/{id}', 'Remove the text of every version, for good'],
    ['get', '/executions/{id}/knowledge', 'The exact knowledge an execution was given'],
    ['get', '/projects/{id}/skills', 'Available skills and what the project uses'],
    ['post', '/projects/{id}/skills', 'Use a skill, or move to its newer version', SkillImportSchema],
    ['get', '/projects/{id}/instructions', 'Whether AGENTS.md and CLAUDE.md match the project knowledge'],
    ['post', '/projects/{id}/instructions', 'Propose to bring them up to date, as a task'],
    ['get', '/housekeeping', 'Disk use of workspaces and logs'],
    ['get', '/housekeeping/plan', 'What a cleanup would remove'],
    ['post', '/housekeeping/clean', 'Carry out the plan whose token is given', Given],
  ];
  for (const [method, path, description, body] of more)
    r.registerPath({
      method,
      path,
      description,
      request: {
        ...(path.includes('{finding}')
          ? { params: id.extend({ finding: z.string() }) }
          : path.includes('{id}')
            ? { params: id }
            : {}),
        ...(body ? { body: json(body) } : {}),
      },
      responses: ok,
    });
  r.registerPath({
    method: 'get',
    path: '/metrics/outcomes',
    description: 'Outcome metrics with sample sizes; docs/metrics.md defines each one',
    request: { query: OutcomeQuerySchema },
    responses: returns(OutcomeReportSchema.meta({ id: 'OutcomeReport' })),
  });
  r.registerPath({
    method: 'get',
    path: '/metrics/outcomes/{metric}/tasks',
    description: 'The tasks behind one metric value',
    request: { params: z.object({ metric: MetricIdSchema }), query: MetricFilterSchema },
    responses: returns(MetricTasksSchema.meta({ id: 'MetricTasks' })),
  });
  const pattern = PatternSchema.meta({ id: 'Pattern' });
  r.registerPath({
    method: 'get',
    path: '/patterns',
    description: 'Problems that come back across tasks, open ones first',
    request: { query: z.object({ project: z.string().optional() }) },
    responses: returns(z.array(pattern)),
  });
  r.registerPath({
    method: 'post',
    path: '/patterns/analyze',
    description: 'Look for recurring problems now; no agent is asked and no quota is used',
    request: { body: json(PatternAnalysisSchema) },
    responses: returns(z.array(pattern)),
  });
  r.registerPath({
    method: 'post',
    path: '/patterns/{id}/dismiss',
    description: 'Dismiss a pattern with a reason; finding it again does not reopen it',
    request: { params: id, body: json(PatternDismissSchema) },
    responses: returns(pattern),
  });
  const proposal = returns(ProposalSchema.meta({ id: 'Proposal' }));
  r.registerPath({
    method: 'get',
    path: '/improvements',
    description: 'Proposed changes to prompts and rules, newest first',
    responses: returns(z.array(ProposalSchema)),
  });
  r.registerPath({
    method: 'post',
    path: '/improvements',
    description: 'Propose a change. A candidate that reaches into a protected area is refused',
    request: { body: json(ProposalCreateSchema) },
    responses: proposal,
  });
  r.registerPath({
    method: 'post',
    path: '/improvements/draft',
    description: 'One agent drafts a proposal for a pattern, read-only; uses quota',
    request: { body: json(ProposalDraftRequestSchema) },
    responses: proposal,
  });
  r.registerPath({
    method: 'get',
    path: '/improvements/{id}',
    description: 'A proposal with its exact diff and the pattern that motivated it',
    request: { params: id },
    responses: proposal,
  });
  r.registerPath({
    method: 'patch',
    path: '/improvements/{id}',
    description: 'Edit a draft',
    request: { params: id, body: json(ProposalEditSchema) },
    responses: proposal,
  });
  r.registerPath({
    method: 'post',
    path: '/improvements/{id}/reject',
    description: 'Reject with a reason; the same change is recognised if proposed again',
    request: { params: id, body: json(ProposalRejectSchema) },
    responses: proposal,
  });
  r.registerPath({
    method: 'get',
    path: '/improvements/{id}/experiments',
    description: 'Experiments of a proposal, what they show and whether they passed',
    request: { params: id },
    responses: returns(z.array(z.record(z.string(), z.unknown()))),
  });
  r.registerPath({
    method: 'post',
    path: '/improvements/{id}/experiments',
    description: 'Compare the candidate with the baseline on the benchmark; uses quota within the budget',
    request: { params: id, body: json(ExperimentStartSchema) },
    responses: returns(z.record(z.string(), z.unknown())),
  });
  r.registerPath({
    method: 'post',
    path: '/improvements/{id}/approve',
    description: 'A person approves the exact text on the evidence of a successful held-out experiment',
    request: { params: id },
    responses: proposal,
  });
  r.registerPath({
    method: 'post',
    path: '/improvements/{id}/promote',
    description: 'Make the approved text the active version for new runs',
    request: { params: id },
    responses: returns(PromotionSchema),
  });
  const taskCauses = returns(TaskCausesSchema.meta({ id: 'TaskCauses' }));
  r.registerPath({
    method: 'get',
    path: '/tasks/{id}/causes',
    description: 'Why the task failed or was sent back, and what keeps coming back',
    request: { params: id },
    responses: taskCauses,
  });
  r.registerPath({
    method: 'post',
    path: '/tasks/{id}/causes',
    description: "Correct one cause; the rule's answer stays on record",
    request: { params: id, body: json(CauseCorrectionSchema.meta({ id: 'CauseCorrection' })) },
    responses: taskCauses,
  });
  r.registerPath({
    method: 'post',
    path: '/tasks/{id}/causes/suggest',
    description: 'Ask an agent about the items no rule covers (uses quota)',
    request: { params: id },
    responses: taskCauses,
  });
  const dataset = z.object({ name: z.string(), version: z.string() });
  const benchmark = json(EvaluationRunRequestSchema.meta({ id: 'EvaluationRunRequest' }));
  r.registerPath({
    method: 'post',
    path: '/evaluations/estimate',
    description: 'What a benchmark run would be likely to use, from past executions; starts nothing',
    request: { body: benchmark },
    responses: ok,
  });
  r.registerPath({
    method: 'post',
    path: '/evaluations/runs',
    description: 'Start a benchmark run (uses quota unless every variant is the mock)',
    request: { body: benchmark },
    responses: ok,
  });
  r.registerPath({ method: 'get', path: '/evaluations/runs', responses: ok });
  r.registerPath({ method: 'get', path: '/evaluations/runs/{id}', request: { params: id }, responses: ok });
  r.registerPath({
    method: 'post',
    path: '/evaluations/runs/{id}/cancel',
    request: { params: id },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/evaluations/runs/{id}/report',
    description: 'Scores and comparison with their uncertainty; ?format=markdown for a document',
    request: { params: id, query: z.object({ format: z.enum(['json', 'markdown']).optional() }) },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/evaluations/datasets',
    description: 'Benchmark datasets; one that was changed after it was published says so in `problem`',
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/evaluations/datasets/{name}/{version}',
    description: 'One dataset version and its cases, without solutions and hidden checks',
    request: { params: dataset },
    responses: ok,
  });
  r.registerPath({
    method: 'post',
    path: '/evaluations/datasets/{name}/{version}/cases/{id}/validate',
    description: 'Check that the hidden checks fail before the work and pass on the solution (in containers)',
    request: { params: dataset.extend({ id: z.string() }) },
    responses: ok,
  });
  r.registerPath({
    method: 'post',
    path: '/evaluations/replay/{taskId}',
    description: 'Make a private `dev` dataset from a completed task, checked in containers',
    request: { params: z.object({ taskId: z.string() }) },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/prompts',
    description: 'Every prompt version, without its text. Versions are immutable.',
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/prompts/{template}',
    description: 'One prompt version with its text (the active one when no version is given)',
    request: {
      params: z.object({ template: z.string() }),
      query: z.object({ version: z.coerce.number().int().positive().optional() }),
    },
    responses: ok,
  });
  r.registerPath({ method: 'get', path: '/roles', description: 'The agent organization', responses: ok });
  r.registerPath({
    method: 'get',
    path: '/audit',
    request: {
      query: z.object({
        taskId: z.string().optional(),
        projectId: z.string().optional(),
        limit: z.string().optional(),
      }),
    },
    responses: ok,
  });
  r.registerPath({
    method: 'get',
    path: '/events',
    description: 'Server-Sent Events stream of FactoryEvent (text/event-stream)',
    responses: { 200: { description: 'event stream', content: { 'text/event-stream': { schema: Event } } } },
  });
  cached = new OpenApiGeneratorV31(r.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'Software Factory API', version: '0.1.0' },
  });
  return cached;
}
