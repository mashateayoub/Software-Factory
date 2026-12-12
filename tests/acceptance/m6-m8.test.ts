/**
 * Acceptance of milestones 6, 7 and 8 against the original roadmap (docs/acceptance/m6-m8.md).
 *
 * - `it` proves something delivered, end to end with the mock provider.
 * - `it.fails` states required behaviour that is missing today. It turns red once the gap is closed:
 *   change it to `it` and update the audit.
 * - `it.todo` is a required deliverable with nothing to test yet.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { JobWorker } from '@factory/orchestration';
import { evaluateGateCommand } from '@factory/policy-engine';
import { buildPrompt } from '@factory/provider-sdk';
import { CORRECT_MATH, approve, createHarness, implReport, multiplyTask } from '../support/harness.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

const harness = () =>
  createHarness({
    implement: () => ({
      edits: [{ path: 'src/math.js', content: CORRECT_MATH }],
      structuredOutput: implReport(),
    }),
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
  });

/** Every `@factory/*` package a package or app imports, from its source. */
function factoryImports(dir: string): string[] {
  const src = join(root, dir, 'src');
  const found = new Set<string>();
  for (const f of readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((x) => /\.tsx?$/.test(x)))
    for (const m of readFileSync(join(src, f), 'utf8').matchAll(/from '@factory\/([a-z-]+)'/g))
      found.add(m[1]!);
  return [...found].sort();
}

describe('M6–M8 together: from an idea to an approvable change', () => {
  it('traces a requirement through decision, task, agent context, gates, review and audit', async () => {
    const h = await harness();
    const spec = await h.service.createSpecification(
      { projectId: h.projectId, title: 'Multiply', idea: 'Multiply two numbers' },
      'owner',
    );
    const job = await h.store.claimJob('w', 60_000);
    await new JobWorker(h.store, h.orchestrator, { owner: 'w', specifications: h.specifications }).process(
      job!,
    );
    expect((await h.service.specificationDetail(spec.id)).specification.state).toBe('REVIEW_PENDING');
    // Nothing is scheduled before a human approves.
    expect(await h.store.listTasks({ projectId: h.projectId })).toEqual([]);

    const { tasks } = await h.service.approveSpecification(spec.id, 'owner');
    const task = tasks[0]!.task;
    expect(task).toMatchObject({ specificationId: spec.id, requirementIds: ['FR-1'] });

    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');

    // M6: the approved decision reached the implementer as trusted knowledge, and that is recorded.
    const impl = h.implementer.requests.find((r) => r.mode === 'implement')!;
    expect(impl.context.find((c) => c.kind === 'knowledge')).toMatchObject({
      trusted: true,
      content: expect.stringContaining('SPEC-001 ADR-1'),
    });
    const d = await h.service.taskDetail(task.id);
    expect(d.executions.find((e) => e.mode === 'implement')!.contextManifest).toEqual([
      expect.objectContaining({ kind: 'decision', title: expect.stringContaining('SPEC-001 ADR-1') }),
    ]);

    // M7: gates ran, the change was reviewed independently, and the trail is complete and ordered.
    expect(d.gates.map((g) => g.result.gate)).toEqual(expect.arrayContaining(['C', 'D', 'E']));
    expect(d.reviews[0]!.provider).toBe('claude-code'); // the harness implements with codex
    const types: string[] = d.audit.map((e) => e.type);
    const at = (t: string) => types.indexOf(t);
    expect(at('task.created')).toBeGreaterThanOrEqual(0);
    expect(at('agent.execution.started')).toBeGreaterThan(at('task.created'));
    expect(at('review.completed')).toBeGreaterThan(at('agent.execution.started'));
    expect(at('approval.requested')).toBeGreaterThan(at('review.completed'));
  });
});

describe('M6 knowledge and skills', () => {
  it('a skill reaches only the kind of work it is for, identically for both providers', async () => {
    const h = await harness();
    const add = (title: string, taskKinds: string[]) =>
      h.service.createKnowledge(
        h.projectId,
        { kind: 'skill', title, body: `${title} body`, taskKinds },
        'me',
      );
    await add('Feature skill', ['feature']);
    await add('Docs skill', ['docs']);
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    await h.service.runNow(t.id);
    for (const req of [
      h.implementer.requests.find((r) => r.mode === 'implement')!,
      h.reviewer.requests.find((r) => r.mode === 'review')!,
    ]) {
      const prompt = buildPrompt(req);
      expect(prompt).toContain('Feature skill body');
      expect(prompt).not.toContain('Docs skill body');
    }
  });

  it.todo('skills registry: input/output contract, tool needs, validation, version, starter skills');
  it.todo('project memory: versions of an entry, expiry, stale detection, deletion');
  it.todo('context retrieval: repository symbol search and file dependency analysis');
  it.todo('versioned prompt templates, with the version recorded on every execution');
  it.todo('provider-specific instruction files (AGENTS.md, CLAUDE.md) generated from one source');
});

describe('M7 quality and security', () => {
  it('risk is classified with reasons, and a human override is recorded', async () => {
    const h = await harness();
    const high = await h.service.createTask(
      multiplyTask(h.projectId, { title: 'Change login permissions' }),
      'me',
    );
    expect(high.risk).toBe('high');
    const overridden = await h.service.createTask(
      multiplyTask(h.projectId, { title: 'Change login permissions', risk: 'low' }),
      'me',
    );
    expect(overridden.risk).toBe('low');
    const created = (await h.service.taskDetail(overridden.id)).audit.find((e) => e.type === 'task.created');
    expect(JSON.stringify(created!.payload)).toContain('explicit override: high -> low');
  });

  it('the factory follows its own dependency direction (.factory/architecture-policy.md)', () => {
    expect(factoryImports('packages/contracts')).toEqual([]);
    expect(factoryImports('packages/domain')).toEqual(['contracts']);
    const allowed = [
      'contracts',
      'domain',
      'policy-engine',
      'provider-sdk',
      'quality-gates',
      'workspace-manager',
    ];
    expect(factoryImports('packages/orchestration').filter((p) => !allowed.includes(p))).toEqual([]);
  });

  // The docs say scanners can be configured as gate E commands; the command policy refuses them.
  it.fails.each([
    ['osv-scanner', '--lockfile', 'package-lock.json'],
    ['semgrep', 'scan', '--error'],
    ['trivy', 'fs', '.'],
    ['npm', 'audit'],
  ])('GAP: %s can run as a security gate command', (...argv) => {
    expect(evaluateGateCommand(argv).decision).toBe('allow');
  });

  it.todo('test matrix derived from the project stack');
  it.todo('architecture fitness functions as a gate for target projects');
  it.todo('quality policy per risk level (high risk needs security analysis and integration tests)');
  it.todo('audit events cannot be updated or deleted, enforced by the database');
  it.todo('agent CLIs run in a dedicated container rather than on the host');
});

describe('M8 complete lifecycle', () => {
  it.todo('architecture output: diagrams, data model, API contracts, threat model');
  it.todo('product backlog: epics and user stories above tasks, with estimated complexity');
  it.todo('CI/CD: generate a pipeline for a project and require its result before merging');
  it.todo('release preparation: version, changelog, SBOM, evidence, rollback plan, readiness report');
  it.todo('staging deployment behind an approval, with health checks and rollback (gate G)');
  it.todo('maintenance workflows: bug reproduction, dependency updates, security patches');
});
