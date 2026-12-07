import { describe, expect, it } from 'vitest';
import { mockPlan } from '@factory/mock-provider';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

const writesCorrect = {
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
};
const base = {
  implement: () => writesCorrect,
  review: (req: { acceptanceCriteria: string[] }) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
};
const modes = (h: Harness) => [
  ...h.implementer.requests.map((r) => ['codex', r.mode]),
  ...h.reviewer.requests.map((r) => ['claude-code', r.mode]),
];

describe('planning mode', () => {
  it('auto skips planning for medium risk', async () => {
    const h = await createHarness(base);
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect(task.planning).toBe('auto');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    expect(modes(h).filter(([, m]) => m === 'plan')).toEqual([]);
    expect(h.implementer.requests[0]!.context.some((c) => c.kind === 'plan')).toBe(false);
  });

  it('single: the implementer plans read-only first; the plan reaches the implementer, never the reviewer', async () => {
    const h = await createHarness({
      ...base,
      plan: () => ({
        structuredOutput: { ...mockPlan(['src/math.js', 'test/multiply.test.js']), summary: 'PLAN-MARKER' },
      }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId, { planning: 'single' }), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    expect(modes(h)).toEqual([
      ['codex', 'plan'],
      ['codex', 'implement'],
      ['claude-code', 'review'],
    ]);
    const [planReq, implReq] = h.implementer.requests;
    expect(planReq).toMatchObject({ mode: 'plan', role: 'technical-lead', policy: { sandbox: 'read-only' } });
    expect(planReq!.outputSchema).toMatchObject({
      required: expect.arrayContaining(['steps', 'filesToChange']),
    });
    const planCtx = implReq!.context.find((c) => c.kind === 'plan');
    expect(planCtx).toMatchObject({ trusted: false });
    expect(planCtx!.content).toContain('PLAN-MARKER');
    expect(JSON.stringify(h.reviewer.requests[0])).not.toContain('PLAN-MARKER');

    expect((await h.store.getStep(task.id, 1, 'plan', 0))?.output.mode).toBe('single');
    const d = await h.service.taskDetail(task.id);
    expect(d.executions.map((e) => e.mode)).toEqual(['plan', 'implement', 'review']);
  });

  it('auto runs dual independent planning for high risk, compares file sets and flags out-of-scope files', async () => {
    const h = await createHarness({
      ...base,
      plan: (_req, _i, provider) => ({
        structuredOutput: mockPlan(
          provider === 'codex' ? ['src/math.js', 'test/multiply.test.js'] : ['src/math.js', 'package.json'],
        ),
      }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId, { risk: 'high' }), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    expect(modes(h).filter(([, m]) => m === 'plan')).toEqual([
      ['codex', 'plan'],
      ['claude-code', 'plan'],
    ]);
    const audit = await h.store.listAudit({ taskId: task.id, limit: 500 });
    expect(audit.find((e) => e.type === 'plan.completed')?.payload).toMatchObject({
      mode: 'dual',
      outOfScope: ['package.json'],
      agreement: {
        shared: ['src/math.js'],
        only: { codex: ['test/multiply.test.js'], 'claude-code': ['package.json'] },
      },
    });
    const planCtx = h.implementer.requests
      .find((r) => r.mode === 'implement')!
      .context.find((c) => c.kind === 'plan');
    expect(planCtx!.title).toContain('Independent implementation plans');
    expect(planCtx!.content).toContain('OUTSIDE the allowed scope and must not be changed: package.json');
  });

  it('none disables planning even for high risk; an invalid plan fails the task', async () => {
    const h = await createHarness(base);
    const t1 = await h.service.createTask(
      multiplyTask(h.projectId, { risk: 'high', planning: 'none' }),
      'test',
    );
    await h.service.runNow(t1.id);
    expect(modes(h).filter(([, m]) => m === 'plan')).toEqual([]);

    const bad = await createHarness({ ...base, plan: () => ({ structuredOutput: { summary: 'no steps' } }) });
    const t2 = await bad.service.createTask(multiplyTask(bad.projectId, { planning: 'single' }), 'test');
    const failed = await bad.service.runNow(t2.id);
    expect(failed.state).toBe('FAILED');
    expect(bad.implementer.requests.map((r) => r.mode)).toEqual(['plan']); // never implemented
  });
});
