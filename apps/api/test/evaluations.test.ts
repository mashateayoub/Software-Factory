import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { publishDataset } from '@factory/evaluation';
import { InMemoryFactoryStore } from '@factory/orchestration';
import { createApp } from '../src/app.js';
import { createContainer, type Container } from '../src/container.js';

const example = fileURLToPath(
  new URL('../../../evaluations/datasets/factory-core/v1/cases/slug-collapses-separators', import.meta.url),
);
let app: INestApplication;
let c: Container;
let base: string;
const get = async (path: string) => {
  const res = await fetch(`${base}${path}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose JSON for assertions
  return { status: res.status, body: (await res.json()) as any };
};

beforeAll(async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'factory-eval-api-'));
  const datasets = join(tmp, 'datasets');
  for (const v of ['v1', 'v2']) {
    cpSync(example, join(datasets, 'sample', v, 'cases/slug-collapses-separators'), { recursive: true });
    await publishDataset(datasets, 'sample', v);
  }
  writeFileSync(join(datasets, 'sample/v2/cases/slug-collapses-separators/repo/README.md'), 'changed');
  c = createContainer(
    {
      FACTORY_WORKSPACE_ROOT: join(tmp, 'ws'),
      FACTORY_ARTIFACT_ROOT: join(tmp, 'art'),
      FACTORY_EVALUATIONS_DIR: datasets,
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

describe('benchmark datasets', () => {
  it('are listed with their checksum; one that was changed says so', async () => {
    const [v1, v2] = (await get('/evaluations/datasets')).body;
    expect(v1).toMatchObject({ name: 'sample', version: 'v1', cases: 1, splits: { dev: 1 }, problem: null });
    expect(v1.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(v2).toMatchObject({ version: 'v2', checksum: null });
    expect(v2.problem).toMatch(/README.md was changed after/);
  });

  it('are described without solutions and hidden checks', async () => {
    const { body } = await get('/evaluations/datasets/sample/v1');
    expect(body.items[0]).toMatchObject({ id: 'slug-collapses-separators', outcome: 'solved' });
    expect(JSON.stringify(body)).not.toMatch(/hidden|argv/);
  });

  it('are refused when changed, unknown or outside the folder', async () => {
    expect((await get('/evaluations/datasets/sample/v2')).status).toBe(400);
    expect((await get('/evaluations/datasets/sample/v3')).status).toBe(404);
    expect((await get('/evaluations/datasets/..%2Fsample/v1')).status).toBe(400);
  });
});
