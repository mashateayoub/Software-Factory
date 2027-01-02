import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, describe, expect, it } from 'vitest';
import { Experiments, Improvements, InMemoryFactoryStore, RunPrompts } from '@factory/orchestration';
import { createEvaluation } from '../../../tests/support/evaluation.js';
import { agent, dataset, start } from '../../../tests/support/experiments.js';
import { createApp } from '../src/app.js';
import { createContainer, type Container } from '../src/container.js';

let app: INestApplication;
let c: Container;
afterAll(async () => {
  await c.close();
  await app.close();
});

describe('approving a proposal over HTTP', () => {
  it('goes from a held-out experiment to a person’s approval to the active version', async () => {
    const store = new InMemoryFactoryStore();
    const datasetsDir = dataset();
    const good = `Read the tests before changing anything (${randomUUID()}).`;
    const knows = (text: string) => text.includes(good);
    // The experiment itself runs outside the API, which would need containers for it.
    const e = createEvaluation({ store, codex: agent(knows), claude: agent(knows), datasetsDir });
    const improvements = new Improvements(store);
    const experiments = new Experiments(store, e.runner, improvements);
    const base = (await RunPrompts.forRun(store, randomUUID(), 1)).compose().render('mode.implement');
    const proposal = await improvements.create(
      {
        target: 'mode.implement',
        content: `${base}\n${good}`,
        title: 'Read the tests first',
        hypothesis: 'more tasks solved',
        metric: 'first_pass_rate',
        expected: { direction: 'increase', by: 0.2 },
        rollback: 'activate the previous version',
      },
      'alice',
    );
    const run = await experiments.start(proposal.id, start(), 'alice');
    await e.drain();

    const tmp = mkdtempSync(join(tmpdir(), 'factory-promotion-api-'));
    c = createContainer(
      {
        FACTORY_WORKSPACE_ROOT: join(tmp, 'ws'),
        FACTORY_ARTIFACT_ROOT: join(tmp, 'art'),
        FACTORY_EVALUATIONS_DIR: datasetsDir,
        FACTORY_PROVIDERS: 'mock',
      } as NodeJS.ProcessEnv,
      { store },
    );
    app = await createApp(c, { logger: false });
    await app.listen(0, '127.0.0.1');
    const url = `${await app.getUrl()}/improvements/${proposal.id}`;
    const post = async (path: string, actor: string) => {
      const res = await fetch(`${url}/${path}`, { method: 'POST', headers: { 'x-factory-actor': actor } });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose JSON for assertions
      return { status: res.status, body: (await res.json()) as any };
    };

    const [view] = (await (await fetch(`${url}/experiments`)).json()) as Array<{ passed: boolean }>;
    expect(view!.passed).toBe(true);
    expect((await post('promote', 'bob')).status).toBeGreaterThanOrEqual(400);
    expect((await post('approve', 'agent:codex')).status).toBeGreaterThanOrEqual(400);
    expect((await post('approve', 'bob')).body).toMatchObject({
      state: 'approved',
      approval: { by: 'bob', experimentId: run.id },
    });
    expect((await post('promote', 'bob')).body).toMatchObject({
      template: 'mode.implement',
      proposalId: proposal.id,
      experimentId: run.id,
      promotedBy: 'bob',
    });
    const after = (await RunPrompts.forRun(store, randomUUID(), 1)).compose();
    expect(after.render('mode.implement')).toBe(proposal.content);
  }, 180_000);
});
