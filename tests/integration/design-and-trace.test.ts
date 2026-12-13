// Contracts, design review and traceability in the specification workflow (ADR 0022).
import { describe, expect, it } from 'vitest';
import type { AgentExecutionRequest, ArchitectureDesign } from '@factory/contracts';
import { InMemoryFactoryStore, JobWorker } from '@factory/orchestration';
import { git } from '@factory/workspace-manager';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  type Harness,
} from '../support/harness.js';
import { richDesign, richProduct } from '../support/rich-design.js';

const sound = { verdict: 'sound', summary: 'ok', findings: [], edgeCases: [] };
const finding = (severity: string, id = 'D-1') => ({
  id,
  severity,
  area: 'simplicity',
  refs: ['read'],
  description: `${severity} problem`,
  suggestion: 'simplify',
});
async function specified(o: {
  designReview?: 'auto' | 'always' | 'never';
  review?: object;
  designs?: ArchitectureDesign[];
}) {
  let n = 0;
  const h = await createHarness({
    store: new InMemoryFactoryStore(),
    implement: () => ({
      edits: [
        { path: 'src/math.js', content: CORRECT_MATH },
        { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
      ],
      structuredOutput: {
        ...implReport(),
        criteriaTests: [
          { criterion: 1, tests: ['multiply'] },
          { criterion: 2, tests: ['a test that does not exist'] },
        ],
      },
    }),
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    specify: (req: AgentExecutionRequest) => ({
      structuredOutput:
        req.role === 'product-manager'
          ? richProduct
          : req.role === 'business-analyst'
            ? sound
            : req.role === 'architecture-reviewer'
              ? (o.review ?? { verdict: 'sound', summary: 'fine', findings: [] })
              : (o.designs?.[n++] ?? richDesign()),
    }),
  });
  const spec = await h.service.createSpecification(
    {
      projectId: h.projectId,
      title: 'Notes',
      idea: 'i',
      ...(o.designReview ? { designReview: o.designReview } : {}),
    },
    'owner',
  );
  const job = (await h.store.claimJob('w', 60_000))!;
  await new JobWorker(h.store, h.orchestrator, { owner: 'w', specifications: h.specifications }).process(job);
  return { h, id: spec.id, detail: await h.service.specificationDetail(spec.id) };
}
const specify = (h: Harness, role: string) =>
  [...h.implementer.requests, ...h.reviewer.requests].filter((r) => r.mode === 'specify' && r.role === role);

describe('independent design review', () => {
  it('is skipped for a small plan, and says so', async () => {
    const { h, detail } = await specified({});
    expect(specify(h, 'architecture-reviewer')).toHaveLength(0);
    expect(detail.specification.outcome).toMatchObject({ designReviewSkipped: 'small plan (2 tasks)' });
  });

  it('runs on the other provider; open findings reach the approver without a revision', async () => {
    const { detail } = await specified({
      designReview: 'always',
      review: { verdict: 'needs_revision', summary: 's', findings: [finding('major')] },
    });
    const { stages } = detail.specification;
    expect(stages['design-review']!.provider).not.toBe(stages.architecture!.provider);
    expect(stages['design-revision']).toBeUndefined();
    expect(detail.designReview!.findings).toHaveLength(1);
  });

  it('a blocking finding gets exactly one revision, which is used', async () => {
    const better = richDesign();
    better.summary = 'Simpler';
    const { h, detail } = await specified({
      designReview: 'always',
      review: { verdict: 'needs_revision', summary: 's', findings: [finding('blocking')] },
      designs: [richDesign(), better],
    });
    expect(detail).toMatchObject({
      specification: { state: 'REVIEW_PENDING' },
      design: { summary: 'Simpler' },
    });
    expect(specify(h, 'solution-architect')).toHaveLength(2);
    expect(specify(h, 'architecture-reviewer')).toHaveLength(1);
  });

  it('a revision that breaks the plan is not used, and the findings stay open', async () => {
    const broken = richDesign();
    broken.summary = 'Broken';
    broken.tasks[0]!.dependsOn = ['nothing'];
    const { detail } = await specified({
      designReview: 'always',
      review: { verdict: 'needs_revision', summary: 's', findings: [finding('blocking')] },
      designs: [richDesign(), broken],
    });
    expect(detail).toMatchObject({
      issues: [],
      design: { summary: 'A notes service' },
      specification: { state: 'REVIEW_PENDING', outcome: { unresolvedDesignFindings: ['D-1'] } },
    });
  });

  it('a design that leaves a section out gets the one repair', async () => {
    const silent = { ...richDesign(), notApplicable: [] };
    const { h, detail } = await specified({ designs: [silent, richDesign()] });
    expect(detail.specification.state).toBe('REVIEW_PENDING');
    expect(JSON.stringify(specify(h, 'solution-architect')[1]!.context)).toContain('deployment is empty');
  });
});

describe('from the design to the commit', () => {
  it('a task gets its contracts, its rules are enforced, and the trace runs both ways', async () => {
    const design = richDesign();
    design.architectureRules = [
      { kind: 'forbid', id: 'no-lib', reason: 'r', from: ['src/**'], to: ['lib/**'] },
    ];
    const { h, id } = await specified({ designs: [design] });
    expect((await h.service.designDocument(id)).diagrams.entities).toContain('Note ||--o{ Tag');
    const { tasks } = await h.service.approveSpecification(id, 'lead', {});
    expect((await h.service.getProject(h.projectId)).quality.architecture.rules).toEqual(
      design.architectureRules,
    );
    const read = tasks.find((t) => t.ref === 'read')!.task;
    expect(read.requiredTests).toEqual(['integration tests']);

    expect((await h.service.runNow(read.id)).state).toBe('APPROVAL_PENDING');
    const request = h.implementer.requests.find((r) => r.mode === 'implement')!;
    const contract = request.context.find((c) => c.kind === 'contract')!;
    expect(contract.content).toContain('/notes/{id}');
    expect(contract.content).not.toContain('/tags');
    const d = await h.service.taskDetail(read.id);
    expect(d.executions.find((e) => e.mode === 'implement')!.contextManifest).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'specification', title: 'GET /notes/{id}', kind: 'endpoint' }),
      ]),
    );

    const [a] = await h.service.listApprovals({ taskId: read.id, status: 'pending' });
    await h.service.decideApproval(a!.id, 'approve', 'lead', null);
    expect((await h.service.mergeNow(read.id, 'lead')).state).toBe('COMPLETED');
    const head = (await git(h.repo, ['rev-parse', 'main'])).stdout.trim();

    const trace = await h.service.traceSpecification(id);
    expect(trace.requirements.map((r) => [r.id, r.status, r.tested])).toEqual([
      ['FR-1', 'done', true],
      ['FR-2', 'open', false],
    ]);
    expect(trace.requirements[1]!.gaps).toEqual(['no test was added or changed for it']);
    expect(trace.tasks[0]).toMatchObject({
      story: 'US-1 Read',
      commit: head,
      approvedBy: 'lead',
      review: { verdict: 'approved' },
      tests: [{ name: 'multiply', file: 'test/multiply.test.js' }],
      // A test that does not exist is not evidence.
      criteria: [{ tests: ['multiply'] }, { tests: [] }],
    });
    expect(trace.markdown).toContain(`| ${head.slice(0, 10)} |`);
    expect(trace.markdown).toContain('No test is linked to this criterion');

    const expected = [
      {
        commit: head,
        task: { key: read.key },
        requirements: [{ id: 'FR-1', statement: 'Notes can be read' }],
      },
    ];
    expect(await h.service.traceSource(h.projectId, { commit: head.slice(0, 12) })).toMatchObject(expected);
    expect((await h.service.traceSource(h.projectId, { path: 'test/multiply.test.js' }))[0]).toMatchObject(
      expected[0]!,
    );
    await expect(h.service.traceSource(h.projectId, { commit: '--all' })).rejects.toThrow(/commit id/);
  });
});
