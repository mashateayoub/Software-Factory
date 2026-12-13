// The quality policy inside the task workflow (ADR 0021).
import { describe, expect, it } from 'vitest';
import { DEFAULT_QUALITY, NO_EXTRA, type GateCommandSpec } from '@factory/contracts';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

const enforce = { risk: { mode: 'enforce' as const, extra: NO_EXTRA } };
const unit: GateCommandSpec = {
  gate: 'D',
  name: 'node-test',
  argv: ['node', '--test'],
  timeoutMs: 60_000,
  type: 'unit',
};
const edits = (...extra: Array<{ path: string; content: string }>) => ({
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
    ...extra,
  ],
  structuredOutput: implReport(),
});
type Options = Parameters<typeof createHarness>[0];
const harness = (o: Partial<Options> = {}) =>
  createHarness({
    implement: () => edits(),
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    ...o,
  });
const started = (h: Harness) => h.implementer.requests.length + h.reviewer.requests.length;

describe('risk policy', () => {
  it('a high-risk task without integration tests stops before any agent runs, saying what to configure', async () => {
    const h = await harness({ quality: enforce });
    const t = await h.service.createTask(multiplyTask(h.projectId, { risk: 'high' }), 'me');
    expect((await h.service.runNow(t.id)).state).toBe('BLOCKED');
    expect(started(h)).toBe(0);
    const reason = (await h.service.taskDetail(t.id)).audit.at(-1)!.payload.reason as string;
    expect(reason).toContain('integration test command');
    expect(reason).toContain('dependency scan set to block');

    // Configured, the same task runs after a retry.
    const before = await h.service.getProject(h.projectId);
    await h.service.updateProject(
      h.projectId,
      {
        gates: [unit, { ...unit, name: 'integration', type: 'integration' }],
        quality: { risk: { mode: 'advise', extra: NO_EXTRA } },
      },
      'me',
    );
    const after = await h.service.getProject(h.projectId);
    expect(after.quality.architecture).toEqual(before.quality.architecture); // other sections untouched
    await h.service.retryTask(t.id, 'me');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    // Only advised: the approver sees what is still missing.
    const [a] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    expect(JSON.stringify(a!.evidence.gates)).toContain('dependency scan set to block');
    expect(JSON.stringify(a!.evidence.gates)).not.toContain('integration test command');
  });

  it('medium risk runs as before', async () => {
    const h = await harness({ quality: enforce });
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
  });

  it('critical work never starts without an approved operational plan', async () => {
    const h = await harness({
      quality: {
        risk: {
          mode: 'enforce',
          extra: { ...NO_EXTRA, medium: { tests: [], scans: [], operationalPlan: true } },
        },
      },
    });
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    expect((await h.service.runNow(t.id)).state).toBe('BLOCKED');
    const plan = { steps: 'deploy', rollback: 'restore the backup', verification: 'check totals' };
    await expect(h.service.attachOperationalPlan(t.id, 'me', { ...plan, rollback: ' ' })).rejects.toThrow();
    await h.service.attachOperationalPlan(t.id, 'ops', plan);
    await h.service.retryTask(t.id, 'me');
    expect((await h.service.runNow(t.id)).state).toBe('BLOCKED');
    const read = async () => (await h.service.getTask(t.id)).operationalPlan!.id;
    const first = await read();
    await h.service.approveOperationalPlan(t.id, 'lead', first);
    // A changed plan needs a new approval, and the old one cannot be used for it.
    await h.service.attachOperationalPlan(t.id, 'ops', { ...plan, steps: 'something else' });
    expect((await h.service.getTask(t.id)).operationalPlan).toMatchObject({ approvedAt: null });
    await expect(h.service.approveOperationalPlan(t.id, 'lead', first)).rejects.toThrow(/read it again/);
    expect((await h.service.getTask(t.id)).operationalPlan).toMatchObject({ approvedAt: null });
    await h.service.approveOperationalPlan(t.id, 'lead', await read());
    await h.service.retryTask(t.id, 'me');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    const types = (await h.service.taskDetail(t.id)).audit.map((e) => e.type);
    expect(types.filter((x) => x.startsWith('task.operational_plan'))).toHaveLength(4);
    // Those who do the work and those who judge it get exactly the approved version.
    for (const r of [
      h.implementer.requests.find((x) => x.mode === 'implement')!,
      h.reviewer.requests.find((x) => x.mode === 'review')!,
    ])
      expect(r.context.find((c) => c.title.startsWith('Approved operational plan'))).toMatchObject({
        trusted: true,
        content: expect.stringMatching(/something else[\s\S]*check totals[\s\S]*restore the backup/),
      });
  });

  it('lowering the risk is recorded and shown to the approver', async () => {
    const h = await harness({ quality: enforce });
    const t = await h.service.createTask(
      multiplyTask(h.projectId, { title: 'Change login permissions', risk: 'low' }),
      'me',
    );
    await h.service.runNow(t.id);
    const [a] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    expect(a!.evidence.riskReasons).toContain('explicit override: high -> low');
  });
});

describe('tests and architecture', () => {
  it('an agent that removes a test is stopped until a person accepts exactly that', async () => {
    const h = await harness({
      implement: () => edits({ path: 'test/add.test.js', content: '// nothing\n' }),
      config: { maxRepairCycles: 1 },
    });
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    expect((await h.service.runNow(t.id)).state).toBe('BLOCKED');
    expect(h.reviewer.requests.filter((r) => r.mode === 'review')).toHaveLength(0);
    const repair = h.implementer.requests.filter((r) => r.mode === 'implement')[1]!;
    expect(JSON.stringify(repair.context)).toContain('was removed');

    const open = (await h.service.getTask(t.id)).weakenedTests;
    expect(open).toEqual([expect.stringMatching(/^removed:test\/add\.test\.js:add#[0-9a-f]{12}$/)]);
    await expect(
      h.service.acceptWeakenedTests(t.id, 'lead', { tests: ['other'], reason: 'x' }),
    ).rejects.toThrow(/not a weakened/);
    await expect(h.service.acceptWeakenedTests(t.id, 'lead', { tests: open, reason: ' ' })).rejects.toThrow();
    await h.service.acceptWeakenedTests(t.id, 'lead', { tests: open, reason: 'add() is covered elsewhere' });
    await h.service.retryTask(t.id, 'lead');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    const d = await h.service.taskDetail(t.id);
    expect(d.audit.find((e) => e.type === 'task.tests.accepted')).toMatchObject({
      actor: 'lead',
      payload: { tests: open, reason: 'add() is covered elsewhere' },
    });
    expect(JSON.stringify(d.approvals.at(-1)!.evidence.gates)).toContain('accepted by a person');
  });

  it('a forbidden import is repaired before review', async () => {
    const h = await harness({
      quality: {
        architecture: {
          mode: 'block',
          rules: [
            { kind: 'forbid', id: 'no-fs', reason: 'math is pure', from: ['src/**'], to: ['npm:node:fs'] },
          ],
        },
      },
      implement: (_r, i) =>
        i === 0 ? edits({ path: 'src/math.js', content: `import 'node:fs';\n${CORRECT_MATH}` }) : edits(),
    });
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    expect(await h.service.runNow(t.id)).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 1 });
    expect(JSON.stringify(h.implementer.requests[1]!.context)).toContain('rule no-fs: math is pure');
  });

  it('proposes a matrix, and an unconfigured required type is shown to the approver', async () => {
    const h = await harness({ gates: [unit] });
    expect(await h.service.proposeTests(h.projectId)).toMatchObject({
      languages: ['JavaScript'],
      matrix: [{ type: 'unit', required: true }],
      configured: ['unit'],
    });
    await h.service.updateProject(
      h.projectId,
      {
        quality: {
          tests: {
            weakened: 'block',
            matrix: [{ type: 'performance', reason: 'slow before', required: true }],
          },
        },
      },
      'me',
    );
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    await h.service.runNow(t.id);
    const [a] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    expect(JSON.stringify(a!.evidence.gates)).toContain('not configured: performance');
    expect(DEFAULT_QUALITY.tests.matrix).toEqual([]);
  });
});
