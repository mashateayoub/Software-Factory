import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git } from '@factory/workspace-manager';
import type { AgentExecutionRequest } from '@factory/contracts';
import {
  BUGGY_MATH,
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

const finding = (id: string, severity: string, description: string) => ({
  id,
  severity,
  category: 'correctness',
  file: 'src/math.js',
  lineStart: 2,
  description,
  evidence: 'e',
  recommendation: 'r',
});
const changes = (...findings: ReturnType<typeof finding>[]) => ({
  structuredOutput: { verdict: 'changes_required', findings, requirementsValidated: [], remainingRisks: [] },
});
const approved = (req: AgentExecutionRequest) => ({ structuredOutput: approve(req.acceptanceCriteria) });
const writes = (math = CORRECT_MATH) => ({
  edits: [
    { path: 'src/math.js', content: math },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
});
const implementations = (h: Harness) => h.implementer.requests.filter((r) => r.mode === 'implement');
const item = (r: AgentExecutionRequest, kind: string) => r.context.find((c) => c.kind === kind);
const start = async (h: Harness) => h.service.createTask(multiplyTask(h.projectId), 'me');

describe('a retry starts from what stopped the last run', () => {
  it('review block: the open findings reach the first implementation; refuted and minor ones do not', async () => {
    const h = await createHarness({
      implement: () => writes(),
      review: (req, i) =>
        i === 0
          ? changes(
              finding('F-1', 'high', 'REAL-PROBLEM'),
              finding('F-2', 'high', 'REFUTED-PROBLEM'),
              finding('F-3', 'low', 'MINOR-PROBLEM'),
            )
          : approved(req),
      verify: () => ({
        structuredOutput: {
          verdicts: [
            { findingId: 'F-1', verdict: 'confirmed', evidence: 'e' },
            { findingId: 'F-2', verdict: 'refuted', evidence: 'e' },
          ],
        },
      }),
      config: { maxRepairCycles: 0 },
    });
    const t = await start(h);
    expect((await h.service.runNow(t.id)).state).toBe('BLOCKED');
    expect(implementations(h)[0]!.context.map((c) => c.kind)).toEqual(['code']); // nothing from a last run

    await h.service.retryTask(t.id, 'me');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    const sent = item(implementations(h)[1]!, 'review-findings')!;
    expect(sent).toMatchObject({ trusted: false, title: expect.stringContaining('fix these first') });
    expect(JSON.parse(sent.content)).toMatchObject([{ description: 'REAL-PROBLEM' }]);
    expect(item(implementations(h)[1]!, 'requirement')).toBeUndefined(); // nobody left a note
  });

  it('gate failure: the failing output reaches the first implementation', async () => {
    const h = await createHarness({
      implement: (_req, i) => writes(i === 0 ? BUGGY_MATH : CORRECT_MATH),
      review: approved,
      config: { maxRepairCycles: 0 },
    });
    const t = await start(h);
    expect((await h.service.runNow(t.id)).state).toBe('BLOCKED');
    await h.service.retryTask(t.id, 'me');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    const sent = item(implementations(h)[1]!, 'test-evidence')!;
    expect(sent.content).toContain('Gate D: FAILED');
    expect(sent.trusted).toBe(false);
    // The fixed run's own evidence is not mixed with the old failure.
    expect(
      item(
        h.reviewer.requests.find((r) => r.mode === 'review')!,
        'test-evidence',
      )!.content,
    ).not.toContain('FAILED');
  });

  it('a run that ended without evidence does not hide the findings before it', async () => {
    const h = await createHarness({
      implement: (_req, i) => (i === 1 ? { status: 'failed' as const } : writes()),
      review: (req, i) => (i === 0 ? changes(finding('F-1', 'high', 'REAL-PROBLEM')) : approved(req)),
      config: { maxRepairCycles: 0 },
    });
    const t = await start(h);
    await h.service.runNow(t.id);
    await h.service.retryTask(t.id, 'me');
    expect((await h.service.runNow(t.id)).state).toBe('FAILED');
    await h.service.retryTask(t.id, 'me');
    await h.service.runNow(t.id);
    expect(item(implementations(h)[2]!, 'review-findings')!.content).toContain('REAL-PROBLEM');
  });

  it('rejection: what people wrote reaches the implementer and the reviewer, in order', async () => {
    const h = await createHarness({ implement: () => writes(), review: approved });
    const t = await start(h);
    await h.service.runNow(t.id);
    const [a] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    await h.service.decideApproval(a!.id, 'reject', 'lead', 'Name it product, not multiply');
    await h.service.retryTask(t.id, 'lead', 'Keep multiply as an alias');
    await h.service.runNow(t.id);
    const impl = item(implementations(h)[1]!, 'requirement')!;
    expect(impl.trusted).toBe(true);
    expect(impl.content).toBe(
      '- Rejected: Name it product, not multiply\n- Retried: Keep multiply as an alias',
    );
    const review = h.reviewer.requests.filter((r) => r.mode === 'review').at(-1)!;
    expect(item(review, 'requirement')!.content).toBe(impl.content);
  });

  it('merge conflict: the branch starts over, with the problems of every earlier attempt marked as such', async () => {
    const h = await createHarness({
      implement: () => writes(),
      review: (req, i) =>
        i === 0 ? changes(finding('F-1', 'high', 'ALREADY-REPAIRED-ONCE')) : approved(req),
    });
    const t = await start(h);
    expect(await h.service.runNow(t.id)).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 1 });
    const [a] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    await h.service.decideApproval(a!.id, 'approve', 'me', null);
    writeFileSync(join(h.repo, 'src/math.js'), 'export function add(a, b) { return b + a; }\n');
    await git(h.repo, ['-c', 'user.name=h', '-c', 'user.email=h@h', 'commit', '-qam', 'conflicting work']);
    expect((await h.service.mergeNow(t.id, 'me')).state).toBe('MERGE_CONFLICT');
    await h.service.retryTask(t.id, 'me');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    const sent = item(implementations(h).at(-1)!, 'review-findings')!;
    expect(sent.content).toContain('ALREADY-REPAIRED-ONCE');
    expect(sent.title).toContain('earlier attempts');
    expect(sent.title).toContain('factory/archive/TASK-001-run1');
  });
});
