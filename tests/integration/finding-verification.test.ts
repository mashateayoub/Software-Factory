import { describe, expect, it } from 'vitest';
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
const writes = (content = CORRECT_MATH) => ({
  edits: [
    { path: 'src/math.js', content },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport('SELF-ASSESSMENT: perfect'),
});
const verdicts = (...v: Array<[string, 'confirmed' | 'refuted' | 'inconclusive']>) => ({
  structuredOutput: {
    verdicts: v.map(([findingId, verdict]) => ({ findingId, verdict, evidence: `checked ${findingId}` })),
  },
});

describe('M7: independent verification of review findings', () => {
  it('a blocking finding refuted with evidence does not trigger a repair; the approver still sees it', async () => {
    const h = await createHarness({
      implement: () => writes(),
      review: () => changes(finding('F-1', 'high', 'multiply is wrong')),
      verify: () => verdicts(['F-1', 'refuted']),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const done = await h.service.runNow(task.id);
    expect(done).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 0 });
    expect(h.implementer.requests.filter((r) => r.mode === 'implement')).toHaveLength(1);
    const d = await h.service.taskDetail(task.id);
    expect(d.reviews[0]).toMatchObject({
      review: { verdict: 'changes_required' },
      verification: [
        expect.objectContaining({ findingId: 'F-1', verdict: 'refuted', evidence: 'checked F-1' }),
      ],
    });
    expect(d.audit.find((e) => e.type === 'review.verified')?.payload).toMatchObject({
      refuted: 1,
      confirmed: 0,
    });
  });

  it('only findings that survive verification reach the repair; critical findings are never dropped', async () => {
    const h = await createHarness({
      implement: () => writes(), // passes the gates; the review is what differs
      review: (req, i) =>
        i === 0
          ? changes(
              finding('F-REFUTED', 'high', 'imaginary problem'),
              finding('F-REAL', 'medium', 'multiply adds'),
              finding('F-CRIT', 'critical', 'critical claim'),
            )
          : { structuredOutput: approve(req.acceptanceCriteria) },
      verify: () => verdicts(['F-REFUTED', 'refuted'], ['F-REAL', 'confirmed'], ['F-CRIT', 'refuted']),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    const repair = h.implementer.requests.filter((r) => r.mode === 'implement')[1]!;
    const sent = repair.context.find((c) => c.kind === 'review-findings')!.content;
    expect(sent).toContain('F-REAL');
    expect(sent).toContain('F-CRIT'); // critical: kept even though refuted
    expect(sent).not.toContain('F-REFUTED');
  });

  it('the verifier never sees the self-assessment, runs read-only, and is not the implementer', async () => {
    const h = await createHarness({
      implement: () => writes(),
      review: () => changes(finding('F-1', 'high', 'claim')),
      verify: () => verdicts(['F-1', 'refuted']),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    expect(h.implementer.requests.some((r) => r.mode === 'verify')).toBe(false); // implementer = codex
    const v = h.reviewer.requests.find((r) => r.mode === 'verify')!;
    expect(v).toMatchObject({ role: 'qa-engineer', policy: { sandbox: 'read-only' } });
    expect(v.context.map((c) => c.kind)).toEqual(['review-findings', 'diff', 'test-evidence']);
    expect(JSON.stringify(v)).not.toContain('SELF-ASSESSMENT');
  });

  it('an unreadable or failed verification keeps every finding (inconclusive)', async () => {
    const h = await createHarness({
      implement: () => writes(), // passes the gates; the review is what differs
      review: (req, i) =>
        i === 0
          ? changes(finding('F-1', 'high', 'multiply adds'))
          : { structuredOutput: approve(req.acceptanceCriteria) },
      verify: () => ({ structuredOutput: { nonsense: true } }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect(await h.service.runNow(task.id)).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 1 });
    const d = await h.service.taskDetail(task.id);
    expect(d.reviews[0]!.verification).toEqual([
      expect.objectContaining({
        findingId: 'F-1',
        verdict: 'inconclusive',
        evidence: 'unreadable verification output',
      }),
    ]);
  });

  it('can be turned off', async () => {
    const h = await createHarness({
      implement: () => writes(), // passes the gates; the review is what differs
      review: (req, i) =>
        i === 0
          ? changes(finding('F-1', 'high', 'x'))
          : { structuredOutput: approve(req.acceptanceCriteria) },
      config: { verifyFindings: false },
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    expect(h.reviewer.requests.some((r) => r.mode === 'verify')).toBe(false);
  });
});
