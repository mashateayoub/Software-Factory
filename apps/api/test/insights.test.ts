import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryFactoryStore } from '@factory/orchestration';
import { createApp } from '../src/app.js';
import { createContainer, type Container } from '../src/container.js';

let app: INestApplication;
let c: Container;
let base: string;
const call = async (path: string, body?: unknown) => {
  const res = await fetch(`${base}${path}`, {
    ...(body
      ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
      : {}),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose JSON for assertions
  return { status: res.status, body: (await res.json()) as any };
};

beforeAll(async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'factory-insights-api-'));
  c = createContainer(
    {
      FACTORY_WORKSPACE_ROOT: join(tmp, 'ws'),
      FACTORY_ARTIFACT_ROOT: join(tmp, 'art'),
      FACTORY_PROVIDERS: 'mock',
    } as NodeJS.ProcessEnv,
    { store: new InMemoryFactoryStore() },
  );
  app = await createApp(c, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
afterAll(async () => {
  await c.close();
  await app.close();
});

describe('metrics and causes', () => {
  it('reports every metric with no value, not zero, when there is no work', async () => {
    const { status, body } = await call('/metrics/outcomes?bucket=week&by=provider');
    expect(status).toBe(200);
    expect(body.metrics.length).toBeGreaterThan(10);
    expect(body.metrics.every((m: { value: unknown; n: number }) => m.value === null && m.n === 0)).toBe(
      true,
    );
    const drill = await call('/metrics/outcomes/lead_time/tasks');
    expect(drill.body).toMatchObject({ id: 'lead_time', items: [] });
  });

  it('refuses unknown filters and tasks', async () => {
    expect((await call('/metrics/outcomes?colour=red')).status).toBe(400);
    expect((await call('/metrics/outcomes/nonsense/tasks')).status).toBe(400);
    expect((await call('/tasks/none/causes')).status).toBe(404);
    expect((await call('/tasks/none/causes', { itemId: 'gate:x', cause: 'weak-test' })).status).toBe(404);
    expect((await call('/tasks/none/causes', { itemId: 'gate:x', cause: 'bad-luck' })).status).toBe(400);
  });
});
