import { describe, expect, it } from 'vitest';
import { buildPrompt } from '@factory/provider-sdk';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
} from '../support/harness.js';

const finding = (id: string, severity: string, description: string) => ({
  id,
  severity,
  category: 'correctness',
  file: 'src/math.js',
  lineStart: 2,
  description,
  evidence: 'reviewer claim',
  recommendation: 'fix it',
});
const changes = (...findings: ReturnType<typeof finding>[]) => ({
  structuredOutput: { verdict: 'changes_required', findings, requirementsValidated: [], remainingRisks: [] },
});
const writes = () => ({
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport('SELF-ASSESSMENT: perfect'),
});

describe('review convergence (ADR 0017)', () => {
  it('a reviewer sees earlier reviews of the task, across retries; the verifier does not', async () => {
    const h = await createHarness({
      implement: () => writes(),
      review: (req, i) =>
        i === 0
          ? changes(finding('F-1', 'medium', 'FIRST-PROBLEM'), finding('F-2', 'low', 'MINOR-PROBLEM'))
          : i === 1
            ? changes(finding('F-1', 'high', 'SECOND-PROBLEM'))
            : { structuredOutput: approve(req.acceptanceCriteria) },
      config: { maxRepairCycles: 1 },
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('BLOCKED');
    await h.service.retryTask(task.id, 'test');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');

    const reviews = h.reviewer.requests.filter((r) => r.mode === 'review');
    expect(reviews).toHaveLength(3);
    const earlier = reviews.map((r) => r.context.find((c) => c.kind === 'review-findings'));
    expect(earlier[0]).toBeUndefined();
    expect(JSON.parse(earlier[1]!.content)).toEqual([
      {
        run: 1,
        cycle: 0,
        findings: [
          expect.objectContaining({
            description: 'FIRST-PROBLEM',
            severity: 'medium',
            blocked: true,
            verification: 'confirmed',
          }),
          expect.objectContaining({ description: 'MINOR-PROBLEM', blocked: false, verification: null }),
        ],
      },
    ]);
    // Run 2 starts at cycle 0 again and still knows about run 1, newest first.
    expect(
      JSON.parse(earlier[2]!.content).map((r: { run: number; cycle: number }) => [r.run, r.cycle]),
    ).toEqual([
      [1, 1],
      [1, 0],
    ]);
    expect(earlier.every((c) => !c || c.trusted === false)).toBe(true);
    expect(JSON.stringify(reviews)).not.toContain('SELF-ASSESSMENT');

    const verify = h.reviewer.requests.filter((r) => r.mode === 'verify');
    expect(JSON.stringify(verify[1])).toContain('SECOND-PROBLEM');
    expect(JSON.stringify(verify[1])).not.toContain('FIRST-PROBLEM');
  });

  it('drops the oldest whole reviews when the history is too long', async () => {
    const h = await createHarness({
      implement: () => writes(),
      review: (req, i) =>
        i < 3
          ? changes(finding('F-1', 'medium', `PROBLEM-${i} ${'x'.repeat(9_000)}`))
          : { structuredOutput: approve(req.acceptanceCriteria) },
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    const last = h.reviewer.requests.filter((r) => r.mode === 'review').at(-1)!;
    const history = JSON.parse(last.context.find((c) => c.kind === 'review-findings')!.content);
    expect(history.map((r: { cycle: number }) => r.cycle)).toEqual([2, 1]);
  });

  it('only a review prompt carries the severity rule', async () => {
    const h = await createHarness({
      implement: () => writes(),
      review: (_req, i) => (i === 0 ? changes(finding('F-1', 'high', 'x')) : changes()),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const has = (mode: string) =>
      [...h.implementer.requests, ...h.reviewer.requests]
        .filter((r) => r.mode === mode)
        .map((r) => buildPrompt(r).includes('a realistic caller'));
    expect(has('review')).toEqual([true, true]);
    expect(has('implement')).toEqual([false, false]);
    expect(has('verify')).toEqual([false]);
  });

  it('an approval says what is still open instead of "approved"', async () => {
    const h = await createHarness({
      implement: () => writes(),
      review: () => changes(finding('F-1', 'low', 'nit')),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    const d = await h.service.taskDetail(task.id);
    expect(d.approvals[0]).toMatchObject({
      evidence: {
        review: {
          verdict: 'changes_required',
          open: [{ severity: 'low', count: 1 }],
          summary: 'no blocking findings; 1 low open',
        },
      },
      justification: expect.stringContaining('no blocking findings; 1 low open'),
    });
    const moved = d.audit.find(
      (e) => e.type === 'task.transitioned' && (e.payload as { to?: string }).to === 'APPROVAL_PENDING',
    );
    expect((moved!.payload as { reason: string }).reason).toBe(
      'gates passed; independent review: no blocking findings; 1 low open',
    );
  });

  const reviewsOf = (h: Awaited<ReturnType<typeof createHarness>>) =>
    h.reviewer.requests.filter((r) => r.mode === 'review');
  /** A repair that touches only the test file. */
  const repairs = (i: number) => {
    const w = writes();
    w.edits[1]!.content = `${MULTIPLY_TEST}${`// repair ${i}\n`.repeat(i)}`;
    return w;
  };
  const at = (id: string, severity: string, description: string, more: Record<string, unknown> = {}) => ({
    ...finding(id, severity, description),
    ...more,
  });

  it('a new medium finding on code no repair touched is shown to the approver and does not block', async () => {
    const h = await createHarness({
      implement: (_req, i) => repairs(i),
      review: (_req, i) =>
        i === 0
          ? changes(at('F-1', 'medium', 'FIRST', { file: 'test/multiply.test.js', lineStart: 1 }))
          : changes(finding('F-1', 'medium', 'WAS-THERE-BEFORE')),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    const d = await h.service.taskDetail(task.id);
    expect(d.reviews.at(-1)!.review.findings[0]).toMatchObject({ severity: 'medium', late: true });
    expect(d.approvals[0]!.justification).toContain(
      'no blocking findings; 1 medium open; 1 raised late, on code that did not change since the last review',
    );
    // The second reviewer saw the findings by name and the repair on its own.
    const second = reviewsOf(h)[1]!;
    expect(second.context.find((c) => c.kind === 'review-findings')!.content).toContain('"ref": "1.0/F-1"');
    const since = second.context.find((c) => c.title.startsWith('What changed since the last review'))!;
    expect(since.content).toContain('+// repair 1');
    expect(since.content).not.toContain('multiply = ');
    expect(reviewsOf(h)[0]!.context.some((c) => c.title.startsWith('What changed since'))).toBe(false);
  });

  it('a high finding on unchanged code, and a medium one that was not fixed, still block', async () => {
    const h = await createHarness({
      implement: (_req, i) => repairs(i),
      review: (_req, i) =>
        [
          changes(finding('F-1', 'medium', 'FIRST')),
          changes(
            at('F-9', 'medium', 'other words', {
              lineStart: 1,
              earlier: { relation: 'repeats', ref: '1.0/F-1' },
            }),
          ),
          changes(at('F-1', 'high', 'SERIOUS', { file: 'src/other.js' })),
        ][i] ?? changes(),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    expect(reviewsOf(h)).toHaveLength(4);
  });

  it('a finding that contradicts an earlier one goes to a person at once, with both texts', async () => {
    const h = await createHarness({
      implement: (_req, i) => repairs(i),
      review: (_req, i) =>
        i === 0
          ? changes(finding('F-1', 'medium', 'MAKE-IT-STRICT'))
          : changes(
              at('F-2', 'medium', 'MAKE-IT-LENIENT', {
                earlier: { relation: 'contradicts', ref: '1.0/F-1' },
              }),
            ),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('BLOCKED');
    expect(reviewsOf(h)).toHaveLength(2); // no further repair
    const d = await h.service.taskDetail(task.id);
    const reason = String(
      (d.audit.filter((e) => e.type === 'task.transitioned').at(-1)!.payload as { reason: string }).reason,
    );
    expect(reason).toContain('MAKE-IT-STRICT');
    expect(reason).toContain('MAKE-IT-LENIENT');

    // The person decides; the next run starts fresh with that decision and is not stopped by run 1.
    await h.service.retryTask(task.id, 'test', 'Keep it strict');
    expect((await h.service.runNow(task.id)).state).toBe('BLOCKED');
    const third = reviewsOf(h)[2]!;
    expect(JSON.stringify(third.context)).toContain('Keep it strict');
    expect(reviewsOf(h).length).toBeGreaterThan(3);
  });
});
