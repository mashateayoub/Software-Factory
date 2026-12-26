// What a gate cannot show and a person checks, and the settings of services for the gates (#162). A whole
// run with a service is in sandboxed-gates.test.ts.
import { describe, expect, it } from 'vitest';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  changesRequired,
} from '../support/harness.js';

const implement = () => ({
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
});
const base = {
  implement,
  review: (req: { acceptanceCriteria: string[] }) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
};
const db = {
  name: 'db',
  image: 'postgres:16-alpine',
  user: '70:70',
  env: { POSTGRES_PASSWORD: 'throwaway-1' },
  ready: ['pg_isready'],
  gateEnv: { DATABASE_URL: 'postgresql://postgres:throwaway-1@db/postgres' },
};

describe('acceptance criteria a person checks', () => {
  it('no agent has to show it, and the approver sees that it is open', async () => {
    const h = await createHarness(base);
    const { id } = await h.service.createTask(
      multiplyTask(h.projectId, {
        acceptanceCriteria: ['multiply works', '[person] It feels fast on a real phone'],
      }),
      'test',
    );
    await h.service.runNow(id);
    for (const r of [...h.implementer.requests, ...h.reviewer.requests]) {
      expect(r.acceptanceCriteria[0]).toBe('multiply works');
      expect(r.acceptanceCriteria[1]).toMatch(
        /^It feels fast on a real phone \(A person checks this one .* is not a finding\.\)$/,
      );
    }
    const { approvals } = await h.service.taskDetail(id);
    expect(approvals.at(-1)!.evidence).toMatchObject({ openCriteria: ['It feels fast on a real phone'] });
  });

  it('can be decided for a task that got stuck, with its author, and counts from the next run', async () => {
    let shown = false;
    const h = await createHarness({
      implement,
      review: (req) => {
        shown = req.acceptanceCriteria[0]!.includes('A person checks this one');
        return { structuredOutput: shown ? approve(req.acceptanceCriteria) : changesRequired() };
      },
    });
    const { id } = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(id)).state).toBe('BLOCKED');
    await expect(h.service.setCriterion(id, 'ana', { criterion: 99, person: true })).rejects.toThrow(
      /no acceptance criterion 99/,
    );
    await h.service.setCriterion(id, 'ana', { criterion: 1, person: true });
    const { audit } = await h.service.taskDetail(id);
    expect(audit.filter((e) => e.type === 'task.criterion.changed')).toMatchObject([
      { actor: 'ana', payload: { criterion: 1, person: true } },
    ]);
    await h.service.retryTask(id, 'ana');
    expect((await h.service.runNow(id)).state).toBe('APPROVAL_PENDING');
    expect(shown).toBe(true);
    // What is waiting for approval was reviewed as it is.
    await expect(h.service.setCriterion(id, 'ana', { criterion: 1, person: false })).rejects.toThrow(
      /only while it does not run/,
    );
  });
});

describe('services for the gates: settings', () => {
  const update = async (h: Awaited<ReturnType<typeof createHarness>>, sandbox: object) =>
    (await h.service.updateProject(h.projectId, { sandbox }, 'test')).sandbox;

  it('stay when somebody changes the rest, and go when somebody says so', async () => {
    const h = await createHarness(base);
    expect((await update(h, { mode: 'container', services: [db] })).services).toMatchObject([
      { ...db, readyTimeoutSeconds: 60, memoryMb: 512 },
    ]);
    expect(await update(h, { mode: 'container', memoryMb: 4096 })).toMatchObject({
      memoryMb: 4096,
      services: [{ name: 'db' }],
    });
    await expect(update(h, { mode: 'host' })).rejects.toThrow(/run in a container/);
    expect((await update(h, { mode: 'host', services: [] })).services).toEqual([]);
  });

  it.each([
    ['root', { ...db, user: '0:0' }],
    ['the group of root', { ...db, user: '70:0' }],
    ['a user by name', { ...db, user: 'postgres' }],
    ['a name that is no host name', { ...db, name: 'My db' }],
    ['an option as image', { ...db, image: '--privileged x' }],
    ['another PATH for the gates', { ...db, gateEnv: { PATH: '/x' } }],
    ['no check for when it is ready', { ...db, ready: [] }],
  ])('never %s', async (_what, service) => {
    const h = await createHarness(base);
    await expect(update(h, { mode: 'container', services: [service] })).rejects.toThrow();
  });

  it('two of them share neither a name nor a variable', async () => {
    const h = await createHarness(base);
    await expect(update(h, { services: [db, { ...db, gateEnv: {} }] })).rejects.toThrow(/named db/);
    await expect(update(h, { services: [db, { ...db, name: 'b' }] })).rejects.toThrow(/set DATABASE_URL/);
  });
});
