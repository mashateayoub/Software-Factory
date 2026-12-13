import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  AgentExecutionResultSchema,
  FactoryEventSchema,
  ProjectCreateSchema,
  ProjectUpdateSchema,
  ModelSettingsSchema,
  KnowledgeCreateSchema,
  KnowledgeUpdateSchema,
  TaskGraphCreateSchema,
  ProviderCapabilitiesSchema,
  ProviderHealthSchema,
  ReviewResultSchema,
  ArchitectureDesignSchema,
  ProductSpecSchema,
  RequirementsAnalysisSchema,
  SpecificationApprovalSchema,
  SpecificationCreateSchema,
  SpecificationEditInputSchema,
  SpecificationStateSchema,
  TaskCreateSchema,
  TaskStateSchema,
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
  ] as const)
    r.registerPath({
      method: 'post',
      path: `/specifications/{id}/${verb}`,
      description,
      request: { params: id, body: json(Note) },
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
