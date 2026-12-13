// Every prompt the factory sends, byte for byte, for all execution modes and specification stages.
// Recorded before prompts became templates (#14). A difference here is a change in what agents are told:
// it needs a new template version, and a deliberate `vitest -u`.
import { describe, expect, it } from 'vitest';
import type { AgentExecutionRequest } from '@factory/contracts';
import { JobWorker } from '@factory/orchestration';
import { mockSpecification } from '@factory/mock-provider';
import { buildPrompt } from '@factory/provider-sdk';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  changesRequired,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

/** Replace what differs between runs and machines: ids, commits and gate results. */
function stable(prompts: string[]): string {
  const ids = new Map<string, string>();
  return (
    prompts
      .join('\n\n================ next prompt ================\n\n')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
        if (!ids.has(id)) ids.set(id, `<id-${ids.size + 1}>`);
        return ids.get(id)!;
      })
      // Results depend on the machine (is Docker available?); they are data, not prompt text.
      .replace(/(Deterministic quality gate results[^\n]*\n```text\n)[\s\S]*?(\n```)/g, '$1<gate results>$2')
      .replace(/Diff [0-9a-f]{10}\.\.[0-9a-f]{10}/g, 'Diff <base>..<head>')
      .replace(/as of commit [0-9a-f]{12}/g, 'as of commit <base>')
  );
}
const sent = (h: Harness, mode: AgentExecutionRequest['mode']) =>
  stable([...h.implementer.requests, ...h.reviewer.requests].filter((r) => r.mode === mode).map(buildPrompt));

describe('prompts are exactly what they were', () => {
  it('plan, implement, review and verify', async () => {
    const h = await createHarness({
      implement: () => ({
        edits: [
          { path: 'src/math.js', content: CORRECT_MATH },
          { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
        ],
        structuredOutput: implReport(),
      }),
      review: (req, i) => ({
        structuredOutput: i === 0 ? changesRequired() : approve(req.acceptanceCriteria),
      }),
      // Findings to verify are listed in the request, so the default script confirms them.
    });
    await h.service.createKnowledge(
      h.projectId,
      { kind: 'convention', title: 'Named exports', body: 'No default exports.' },
      'me',
    );
    const t = await h.service.createTask(multiplyTask(h.projectId, { planning: 'dual' }), 'me');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    for (const mode of ['plan', 'implement', 'review', 'verify'] as const)
      await expect(sent(h, mode)).toMatchFileSnapshot(`../fixtures/prompts/${mode}.txt`);
  });

  it('every specification stage, with feedback from a rejected run', async () => {
    const calls = new Map<string, number>();
    const h = await createHarness({
      implement: () => ({}),
      review: () => ({}),
      specify: (req) => {
        const i = calls.get(req.role) ?? 0;
        calls.set(req.role, i + 1);
        const out = mockSpecification(req) as Record<string, unknown>;
        if (req.role === 'business-analyst' && i === 0)
          Object.assign(out, {
            verdict: 'needs_revision',
            findings: [
              {
                id: 'A-1',
                kind: 'missing',
                severity: 'blocking',
                requirementIds: [],
                description: 'd',
                suggestion: 's',
              },
            ],
          });
        if (req.role === 'solution-architect' && i === 0)
          out.tasks = [{ ...(out.tasks as object[])[0], requirementIds: ['FR-9'] }];
        return { structuredOutput: out };
      },
    });
    const run = async () => {
      const job = await h.store.claimJob('w', 60_000);
      await new JobWorker(h.store, h.orchestrator, { owner: 'w', specifications: h.specifications }).process(
        job!,
      );
    };
    const spec = await h.service.createSpecification(
      { projectId: h.projectId, title: 'A {{title}} with braces', idea: 'Idea with {{idea}} and $& in it' },
      'me',
    );
    await run();
    expect(Object.keys((await h.service.specificationDetail(spec.id)).specification.stages)).toHaveLength(6);
    await h.service.rejectSpecification(spec.id, 'me', {});
    await h.service.rerunSpecification(spec.id, 'me', { note: 'Make it smaller' });
    await run();
    await expect(sent(h, 'specify')).toMatchFileSnapshot('../fixtures/prompts/specify.txt');
  });
});
