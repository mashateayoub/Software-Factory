import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { MAX_DOCUMENTS, MAX_MATERIAL_CHARS } from '@factory/contracts';
import { MockAgentProvider } from '@factory/mock-provider';
import { InMemoryFactoryStore } from '@factory/orchestration';
import { createApp } from '../src/app.js';
import { createContainer, type Container } from '../src/container.js';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createTinyRepo,
  implReport,
} from '../../../tests/support/harness.js';

let app: INestApplication;
let c: Container;
let base: string;
const token = 'test-token-1234567890';
const call = async (method: string, path: string, body?: unknown, auth = true) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-factory-actor': 'alice',
      ...(auth ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose JSON for assertions
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};

beforeAll(async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'factory-api-'));
  c = createContainer(
    { FACTORY_WORKSPACE_ROOT: join(tmp, 'ws'), FACTORY_ARTIFACT_ROOT: join(tmp, 'art') } as NodeJS.ProcessEnv,
    {
      store: new InMemoryFactoryStore(),
      providers: [
        new MockAgentProvider(
          () => ({
            edits: [
              { path: 'src/math.js', content: CORRECT_MATH },
              { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
            ],
            structuredOutput: implReport(),
          }),
          // Default roles (ADR 0016): Claude Code implements, Codex reviews.
          { id: 'claude-code' },
        ),
        new MockAgentProvider((req) => ({ structuredOutput: approve(req.acceptanceCriteria) }), {
          id: 'codex',
        }),
      ],
    },
  );
  app = await createApp(c, { token, logger: false });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
  base = base.replace('[::1]', '127.0.0.1');
});
afterAll(async () => {
  await c.close();
  await app.close();
});

describe('Factory API', () => {
  it('health is public, everything else requires the token', async () => {
    expect((await call('GET', '/health', undefined, false)).body.status).toBe('ok');
    expect((await call('GET', '/projects', undefined, false)).status).toBe(403);
  });

  it('reads the largest documents the contract allows, and says when a request is larger', async () => {
    const documents = (n: number, content: string) =>
      Array.from({ length: n }, (_, i) => ({ title: `${i}.md`, content }));
    // The longest way to write a character in JSON; the project does not exist, so nothing is created.
    const largest = documents(MAX_DOCUMENTS, `a${'\u0001'.repeat(MAX_MATERIAL_CHARS - 2)}b`);
    const post = (docs: unknown) =>
      call('POST', '/specifications', { projectId: randomUUID(), title: 'x', documents: docs });
    expect(await post(largest)).toMatchObject({ status: 404, body: { error: { code: 'NOT_FOUND' } } });
    const { status, body } = await post(documents(80, 'x'.repeat(MAX_MATERIAL_CHARS)));
    expect(status).toBe(413);
    expect(body.error.message).toMatch(/too large/);
  });

  it('serves an OpenAPI document generated from the contracts', async () => {
    const { body } = await call('GET', '/openapi.json');
    expect(body.openapi).toBe('3.1.0');
    expect(Object.keys(body.paths)).toContain('/tasks/{id}/run');
    expect(Object.keys(body.components.schemas)).toEqual(
      expect.arrayContaining(['TaskCreate', 'ReviewResult']),
    );
  });

  it('runs the vertical slice over HTTP and records the actor', async () => {
    const repo = await createTinyRepo();
    const project = await call('POST', '/projects', {
      name: 'api tiny',
      repositoryPath: repo,
      gates: [{ gate: 'D', name: 'test', argv: ['node', '--test'], timeoutMs: 60000 }],
      sandbox: { mode: 'host' }, // CI runs these tests where Docker is not available
    });
    expect(project.status, JSON.stringify(project.body)).toBe(201);
    const task = await call('POST', '/tasks', {
      projectId: project.body.id,
      title: 'Add multiply',
      objective: 'multiply',
      acceptanceCriteria: ['multiply(2,3)=6'],
      allowedPaths: ['src/**', 'test/**'],
    });
    expect(task.body.state, JSON.stringify(task.body)).toBe('READY');
    const run = await call('POST', `/tasks/${task.body.id}/run`, { wait: true });
    expect(run.body.task?.state, JSON.stringify(run.body)).toBe('APPROVAL_PENDING');
    // Routed by the container's default roles (ADR 0016).
    expect(run.body.task).toMatchObject({ implementerProvider: 'claude-code', reviewerProvider: 'codex' });
    const approvals = await call('GET', '/approvals?status=pending');
    expect(approvals.body).toHaveLength(1);
    const decided = await call('POST', `/approvals/${approvals.body[0].id}/approve`, { note: 'ship it' });
    expect(decided.body).toMatchObject({ status: 'approved', decidedBy: 'alice' });
    const detail = await call('GET', `/tasks/${task.body.id}`);
    expect(detail.body.task.state).toBe('APPROVED');
    const events = await call('GET', `/executions/${detail.body.executions[0].id}/events`);
    expect(events.body.map((e: { type: string }) => e.type)).toContain('file_change');
    const audit = await call('GET', `/audit?taskId=${task.body.id}`);
    expect(
      audit.body.some(
        (e: { actor: string; type: string }) => e.actor === 'alice' && e.type === 'approval.granted',
      ),
    ).toBe(true);
  });

  it('maps errors to HTTP status codes', async () => {
    expect((await call('GET', '/tasks/does-not-exist')).status).toBe(404);
    expect((await call('POST', '/tasks', { title: 'missing fields' })).status).toBe(400);
    expect(
      (await call('POST', '/projects', { name: 'x', repositoryPath: '/definitely/not/a/repo' })).status,
    ).toBe(400);
  });

  it('rejects illegal transitions with 409', async () => {
    const repo = await createTinyRepo();
    const project = await call('POST', '/projects', { name: 'api tiny 2', repositoryPath: repo });
    const task = await call('POST', '/tasks', {
      projectId: project.body.id,
      title: 't',
      objective: 'o',
      acceptanceCriteria: ['a'],
      allowedPaths: ['src/**'],
    });
    expect((await call('POST', `/tasks/${task.body.id}/retry`, {})).status).toBe(409);
  });
});

describe('dashboard support', () => {
  it('serves the task diff from git', async () => {
    const repo = await createTinyRepo();
    const p = await call('POST', '/projects', {
      name: `diff ${Date.now()}`,
      repositoryPath: repo,
      gates: [{ gate: 'D', name: 'node-test', argv: ['node', '--test'] }],
      sandbox: { mode: 'host' },
    });
    const t = await call('POST', '/tasks', {
      projectId: p.body.id,
      title: 'Add multiply',
      objective: 'Add multiply',
      acceptanceCriteria: ['works'],
      allowedPaths: ['src/**', 'test/**'],
    });
    expect((await call('POST', `/tasks/${t.body.id}/run`, { wait: true })).body.task.state).toBe(
      'APPROVAL_PENDING',
    );
    const d = await call('GET', `/tasks/${t.body.id}/diff`);
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ branch: 'factory/feature/TASK-001' });
    expect(d.body.files).toEqual(
      expect.arrayContaining([
        { path: 'src/math.js', added: 1, removed: 0 },
        { path: 'test/multiply.test.js', added: 4, removed: 0 },
      ]),
    );
    expect(d.body.patch).toContain('+export function multiply');
    expect((await call('GET', `/tasks/${t.body.id}/diff`, undefined, false)).status).not.toBe(200); // token still required
  });

  it('serves the built dashboard at /ui (SPA fallback) without opening the API', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dash-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>dash</title>');
    const dash = await createApp(c, { token, logger: false, dashboardDir: dir });
    await dash.listen(0, '127.0.0.1');
    const url = (await dash.getUrl()).replace('[::1]', '127.0.0.1');
    try {
      const root = await fetch(`${url}/`, { redirect: 'manual' });
      expect([root.status, root.headers.get('location')]).toEqual([302, '/ui/']);
      expect(await (await fetch(`${url}/ui/`)).text()).toContain('<title>dash</title>');
      expect(await (await fetch(`${url}/ui/task/some-id`)).text()).toContain('<title>dash</title>');
      expect((await fetch(`${url}/projects`)).status).not.toBe(200); // static UI is public, data is not
    } finally {
      await dash.close();
    }
  });

  it('runs the specification lifecycle over HTTP: create, inspect, cancel, rerun; roles are listed', async () => {
    const repo = await createTinyRepo();
    const p = await call('POST', '/projects', {
      name: 'spec-api',
      repositoryPath: repo,
      defaultBranch: 'main',
    });
    const created = await call('POST', '/specifications', {
      projectId: p.body.id,
      title: 'Idea',
      idea: 'A small tool',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ key: 'SPEC-001', state: 'DRAFTING' });
    expect((await call('POST', '/specifications', { projectId: p.body.id, title: 'x' })).status).toBe(400);
    const detail = await call('GET', `/specifications/${created.body.id}`);
    expect(detail.body).toMatchObject({ specification: { state: 'DRAFTING' }, product: null, issues: [] });
    // Not approvable before agents have produced a plan.
    expect((await call('POST', `/specifications/${created.body.id}/approve`, {})).status).toBe(409);
    expect((await call('POST', `/specifications/${created.body.id}/cancel`)).body.state).toBe('CANCELLED');
    const rerun = await call('POST', `/specifications/${created.body.id}/rerun`, { note: 'smaller' });
    expect(rerun.body).toMatchObject({ state: 'DRAFTING', runNumber: 2, outcome: { feedback: 'smaller' } });
    const list = await call('GET', `/specifications?projectId=${p.body.id}`);
    expect(list.body).toHaveLength(1);
    expect((await call('GET', '/specifications?state=NOPE')).status).toBe(400);
    const roles = await call('GET', '/roles');
    expect(roles.body.map((r: { id: string }) => r.id)).toEqual(
      expect.arrayContaining(['product-manager', 'business-analyst', 'solution-architect']),
    );
    const doc = await call('GET', '/openapi.json');
    expect(Object.keys(doc.body.paths)).toContain('/specifications/{id}/approve');
  });

  it('reads and saves model settings: validated, versioned, audited, and listed in OpenAPI', async () => {
    const view = await call('GET', '/settings/models');
    expect(view.body).toMatchObject({
      saved: {},
      environment: {},
      effective: {},
      version: 0,
      updatedBy: null,
    });
    expect(view.body.effortLevels.codex).toEqual(['minimal', 'low', 'medium', 'high', 'xhigh']);

    const settings = {
      codex: { modes: { review: { effort: 'xhigh' } } },
      'claude-code': { effort: 'medium' },
    };
    const saved = await call('PUT', '/settings/models', { settings, version: 0 });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({
      saved: settings,
      effective: settings,
      version: 1,
      updatedBy: 'alice',
    });
    // Someone else's edit based on the old version is refused, not silently overwritten.
    expect((await call('PUT', '/settings/models', { settings: {}, version: 0 })).status).toBe(409);
    // Invalid values are rejected: an effort Codex does not accept, an unknown key.
    expect(
      (await call('PUT', '/settings/models', { settings: { codex: { effort: 'max' } }, version: 1 })).status,
    ).toBe(400);
    expect((await call('PUT', '/settings/models', { settings: { gpt: {} }, version: 1 })).status).toBe(400);
    const audit = await call('GET', '/audit?projectId=factory');
    expect(
      audit.body.some(
        (e: { type: string; actor: string }) => e.type === 'settings.updated' && e.actor === 'alice',
      ),
    ).toBe(true);
    // Back to empty for the other tests.
    expect((await call('PUT', '/settings/models', { settings: {}, version: 1 })).body.version).toBe(2);
    const doc = await call('GET', '/openapi.json');
    expect(Object.keys(doc.body.paths)).toContain('/settings/models');
  });
});
