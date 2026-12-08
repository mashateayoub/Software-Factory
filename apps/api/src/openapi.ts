import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  AgentExecutionResultSchema,
  FactoryEventSchema,
  ProjectCreateSchema,
  ProjectUpdateSchema,
  KnowledgeCreateSchema,
  KnowledgeUpdateSchema,
  TaskGraphCreateSchema,
  ProviderCapabilitiesSchema,
  ProviderHealthSchema,
  ReviewResultSchema,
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
  r.registerPath({ method: 'get', path: '/projects', responses: ok });
  r.registerPath({ method: 'get', path: '/projects/{id}', request: { params: id }, responses: ok });
  r.registerPath({
    method: 'patch',
    path: '/projects/{id}',
    description: 'Change scheduling (auto-run) or budget',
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
