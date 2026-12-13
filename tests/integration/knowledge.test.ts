import { describe, expect, it } from 'vitest';
import { CONTEXT_BUDGET_CHARS, assembleContext } from '@factory/orchestration';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

const writes = (path = 'src/math.js', content = CORRECT_MATH) => ({
  edits: [
    { path, content },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
});
const harness = () =>
  createHarness({
    implement: () => writes(),
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
  });
const add = (h: Harness, k: Record<string, unknown>) => h.service.createKnowledge(h.projectId, k, 'lead');
const knowledgeOf = (req: { context: Array<{ kind: string; content: string; trusted: boolean }> }) =>
  req.context.find((c) => c.kind === 'knowledge');

describe('M6: knowledge and context', () => {
  it('gives each execution the knowledge that applies to it, with the reason recorded', async () => {
    const h = await harness();
    await add(h, {
      kind: 'convention',
      title: 'Use ESM named exports',
      body: 'Export functions by name; no default exports.',
    });
    await add(h, {
      kind: 'decision',
      title: 'Math helpers are pure',
      body: 'No I/O in src/math.js; multiply must stay pure.',
      appliesTo: ['src/math.js'],
    });
    await add(h, {
      kind: 'skill',
      title: 'React component checklist',
      body: 'Only for UI work.',
      roles: ['frontend-engineer'],
    });
    await add(h, {
      kind: 'convention',
      title: 'Docs tone',
      body: 'Write docs in plain English.',
      appliesTo: ['docs/**'],
    });
    const archived = await add(h, { kind: 'convention', title: 'Old rule', body: 'Outdated.' });
    await h.service.updateKnowledge(archived.id, { status: 'archived' }, 'lead');

    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');

    const impl = h.implementer.requests.find((r) => r.mode === 'implement')!;
    const k = knowledgeOf(impl)!;
    expect(k.trusted).toBe(true);
    expect(k.content).toContain('Math helpers are pure');
    expect(k.content).toContain('Use ESM named exports');
    for (const excluded of ['React component checklist', 'Docs tone', 'Old rule'])
      expect(k.content).not.toContain(excluded);
    // The decision scoped to the touched file ranks above the project-wide convention.
    expect(k.content.indexOf('Math helpers are pure')).toBeLessThan(
      k.content.indexOf('Use ESM named exports'),
    );

    const exec = (await h.service.taskDetail(task.id)).executions.find((e) => e.mode === 'implement')!;
    expect(exec.contextManifest!.filter((m) => m.source === 'knowledge')).toEqual([
      expect.objectContaining({
        source: 'knowledge',
        title: 'Math helpers are pure',
        reason: expect.stringContaining('applies to src/math.js'),
      }),
      expect.objectContaining({
        source: 'knowledge',
        title: 'Use ESM named exports',
        reason: expect.stringContaining('project-wide'),
      }),
    ]);
    // Reviewers see the same knowledge (to judge against it); the review's own context follows it.
    const review = h.reviewer.requests.find((r) => r.mode === 'review')!;
    expect(review.context.map((c) => c.kind)).toEqual(['knowledge', 'code', 'diff', 'test-evidence']);
  });

  it('verification gets no extra context, and the budget keeps the best entries', async () => {
    const h = await harness();
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const project = await h.service.getProject(h.projectId);
    for (let i = 0; i < 12; i++)
      await add(h, { kind: 'lesson', title: `Filler ${i}`, body: 'x'.repeat(1500) });
    await add(h, {
      kind: 'decision',
      title: 'Multiply semantics',
      body: 'multiply(a, b) returns the product.',
      appliesTo: ['src/**'],
    });
    const t = await h.service.getTask(task.id);
    expect(await assembleContext(h.store, project, t, 'verify', 'qa-engineer')).toEqual({
      items: [],
      manifest: [],
    });
    const ctx = await assembleContext(h.store, project, t, 'implement', 'backend-engineer');
    expect(ctx.items[0]!.content.length).toBeLessThanOrEqual(CONTEXT_BUDGET_CHARS);
    expect(ctx.manifest[0]).toMatchObject({ title: 'Multiply semantics' });
    expect(ctx.manifest.length).toBeLessThan(13); // the budget cut some fillers
  });

  it('includes related completed work that touched overlapping files', async () => {
    const h = await harness();
    const first = await h.service.createTask(multiplyTask(h.projectId, { title: 'First multiply' }), 'test');
    await h.service.runNow(first.id);
    const [a] = await h.service.listApprovals({ taskId: first.id, status: 'pending' });
    await h.service.decideApproval(a!.id, 'approve', 'lead', null);
    await h.service.mergeNow(first.id, 'lead');
    const second = await h.service.createTask(multiplyTask(h.projectId, { title: 'Second change' }), 'test');
    const preview = await h.service.contextPreview(second.id);
    expect(
      preview.items.find((c) => c.title === 'Related completed work in this project')?.content,
    ).toContain('TASK-001 First multiply');
  });

  it('learns from outcomes: a repaired finding becomes a proposed lesson, used only after approval', async () => {
    const h = await createHarness({
      implement: () => writes(),
      review: (req, i) =>
        i === 0
          ? {
              structuredOutput: {
                verdict: 'changes_required',
                findings: [
                  {
                    id: 'F-1',
                    severity: 'high',
                    category: 'correctness',
                    file: 'src/math.js',
                    lineStart: 2,
                    description: 'multiply must handle negative numbers',
                    evidence: 'multiply(-2,4)',
                    recommendation: 'cover negatives in tests',
                  },
                ],
                requirementsValidated: [],
                remainingRisks: [],
              },
            }
          : { structuredOutput: approve(req.acceptanceCriteria) },
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(task.id)).reviewCycles).toBe(1);
    const [a] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });
    await h.service.decideApproval(a!.id, 'approve', 'lead', null);
    expect((await h.service.mergeNow(task.id, 'lead')).state).toBe('COMPLETED');

    const [lesson] = await h.service.listKnowledge(h.projectId, { status: 'proposed' });
    expect(lesson).toMatchObject({
      kind: 'lesson',
      title: 'correctness: multiply must handle negative numbers',
      source: 'factory',
      appliesTo: ['src/math.js'],
      provenance: { taskKey: 'TASK-001', findingId: 'F-1' },
    });

    const next = await h.service.createTask(multiplyTask(h.projectId, { title: 'Next math change' }), 'test');
    expect(
      (await h.service.contextPreview(next.id)).items.find((c) => c.kind === 'knowledge'),
    ).toBeUndefined(); // proposed: not used

    const approved = await h.service.updateKnowledge(lesson!.id, { status: 'active' }, 'lead');
    expect(approved).toMatchObject({ status: 'active', appliesTo: ['src/math.js'], tags: ['correctness'] }); // nothing else changed
    const preview = await h.service.contextPreview(next.id);
    expect(preview.items.find((c) => c.kind === 'knowledge')?.content).toContain(
      'multiply must handle negative numbers',
    );
    expect(preview.manifest).toContainEqual(
      expect.objectContaining({ kind: 'lesson', reason: expect.stringContaining('applies to src/math.js') }),
    );
    const audit = await h.store.listAudit({ projectId: h.projectId, limit: 500 });
    expect(audit.find((e) => e.type === 'knowledge.updated')).toMatchObject({
      actor: 'lead',
      payload: { status: { from: 'proposed', to: 'active' } },
    });
  });
});
