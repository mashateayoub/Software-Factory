/**
 * Acceptance of milestones 6, 7 and 8 against the original roadmap (docs/acceptance/m6-m8.md).
 *
 * - `it` proves something delivered, end to end with the mock provider.
 * - `it.todo` is a required deliverable with nothing to test yet. Replace it with a real test and update
 *   the audit once the gap is closed.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { architectureViolations, indexCommit } from '@factory/code-index';
import { ArchitecturePolicySchema, DEFAULT_QUALITY, NO_EXTRA } from '@factory/contracts';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import { riskRequirement } from '@factory/domain';
import { JobWorker, makeEvent } from '@factory/orchestration';
import { buildPrompt } from '@factory/provider-sdk';
import { architectureGate, runGates, scanInfrastructure, scannerGate } from '@factory/quality-gates';
import { repository } from '../../packages/code-index/test/support.js';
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

/** A fresh rule pack, so that the test does not download one. */
function rulesCache(): string {
  const dir = mkdtempSync(join(tmpdir(), 'acceptance-rules-'));
  mkdirSync(join(dir, 'semgrep-rules'));
  writeFileSync(join(dir, 'semgrep-rules/default.yml'), 'rules:\n- id: x\n');
  return dir;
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
    const given = d.executions.find((e) => e.mode === 'implement')!.contextManifest!;
    expect(given.filter((m) => m.source === 'knowledge')).toEqual([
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
  it('prompts are versioned, and every execution names the exact versions it was given', async () => {
    const h = await harness();
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    await h.service.runNow(t.id);
    const { executions } = await h.service.taskDetail(t.id);
    for (const e of executions) {
      expect(e.prompts!.length).toBeGreaterThan(0);
      for (const p of e.prompts!.filter((x) => x.version !== null))
        expect((await h.service.getPrompt(p.template, p.version!)).checksum).toBe(p.checksum);
    }
  });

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

  it('the factory respects its own architecture rules, checked as it checks other projects', async () => {
    const rules = ArchitecturePolicySchema.shape.rules.parse(
      JSON.parse(readFileSync(join(root, '.factory/architecture-rules.json'), 'utf8')),
    );
    const violations = architectureViolations(await indexCommit(root, 'HEAD'), rules);
    expect(violations.map((v) => `${v.file}:${v.line} ${v.message} [${v.rule}]`)).toEqual([]);
  });

  it('a change that adds a known vulnerability is stopped, with the advisory named', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'acceptance-scan-'));
    const git = (...a: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', dir, ...a],
        { encoding: 'utf8' },
      ).trim();
    git('init', '-q');
    git('commit', '-qm', 'base', '--allow-empty');
    const base = git('rev-parse', 'HEAD');
    writeFileSync(
      join(dir, 'package-lock.json'),
      '{"packages":{"node_modules/lodash":{"version":"4.17.15"}}}',
    );
    git('add', '.');
    git('commit', '-qm', 'change');
    const results = await runGates({
      workspacePath: dir,
      artifactDir: mkdtempSync(join(tmpdir(), 'acceptance-art-')),
      commands: [],
      docker: join(root, 'tests/fixtures/scanner-bin/docker'),
      scanners: {
        dependencies: { mode: 'block', minSeverity: 'high' },
        staticAnalysis: { mode: 'block', minSeverity: 'high' },
        infrastructure: { mode: 'off', minSeverity: 'high' },
      },
      change: { repoPath: dir, base, head: git('rev-parse', 'HEAD') },
      scannerCacheDir: rulesCache(),
    });
    expect(results.filter((r) => r.blocking)).toMatchObject([
      { gate: 'E', status: 'FAILED', summary: expect.stringContaining('CVE-2021-23337') },
    ]);
  });

  it('an infrastructure change that hands a container control of its host is stopped', async () => {
    const { change } = repository(
      { 'compose.yml': 'services: {}\n' },
      { 'compose.yml': 'services:\n  a:\n    image: app:1\n    privileged: true\n' },
    );
    const scan = await scanInfrastructure(change, {
      scratchRoot: mkdtempSync(join(tmpdir(), 'acceptance-infra-')),
      cacheDir: mkdtempSync(join(tmpdir(), 'acceptance-infra-')),
      docker: join(root, 'tests/fixtures/scanner-bin/docker'),
    });
    expect(scannerGate('infrastructure scan', { mode: 'block', minSeverity: 'high' }, scan)).toMatchObject({
      blocking: true,
      summary: expect.stringContaining('compose-privileged'),
    });
  });

  it('a test matrix is proposed from the stack, and a missing required type reaches the approver', async () => {
    const h = await harness();
    const { matrix } = await h.service.proposeTests(h.projectId);
    expect(matrix.length).toBeGreaterThan(0);
    const required = { type: 'integration' as const, reason: 'agreed', required: true };
    await h.service.updateProject(
      h.projectId,
      { quality: { tests: { weakened: 'block', matrix: [...matrix, required] } } },
      'me',
    );
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    await h.service.runNow(t.id);
    const [a] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    expect(JSON.stringify(a!.evidence.gates)).toContain('not configured: unit, integration');
  });

  it('a target project has its own architecture rules, checked by a gate', async () => {
    const { change } = repository({ 'db.ts': '' }, { 'ui.ts': "import './db';\n" });
    const rules = [
      { kind: 'forbid' as const, id: 'ui-db', reason: 'go through the API', from: ['ui.ts'], to: ['db.ts'] },
    ];
    expect(await architectureGate({ mode: 'block', rules }, change)).toMatchObject({
      gate: 'C',
      status: 'FAILED',
    });
  });

  it('each risk level has its own minimum, which no project can lower', () => {
    const quality = { ...DEFAULT_QUALITY, risk: { mode: 'enforce' as const, extra: NO_EXTRA } };
    expect(riskRequirement('low', quality)).toEqual({ tests: [], scans: [], operationalPlan: false });
    expect(riskRequirement('high', quality)).toEqual({
      tests: ['integration'],
      scans: ['dependencies', 'staticAnalysis'],
      operationalPlan: false,
    });
    expect(riskRequirement('critical', quality).operationalPlan).toBe(true);
  });

  it.skipIf(!process.env.DATABASE_URL)('PostgreSQL refuses to change or delete an audit event', async () => {
    const prisma = new PrismaClient();
    const id = randomUUID();
    await new PrismaFactoryStore(prisma).appendAudit(
      makeEvent('project.created', { projectId: id, correlationId: id }, 'me', { name: 'x' }),
    );
    const where = { projectId: id };
    await expect(prisma.auditEvent.updateMany({ where, data: { actor: 'other' } })).rejects.toThrow(
      /cannot be changed/,
    );
    await expect(prisma.auditEvent.deleteMany({ where })).rejects.toThrow(/cannot be changed/);
    await expect(prisma.$executeRaw`TRUNCATE "AuditEvent"`).rejects.toThrow(/cannot be changed/);
    expect(await prisma.auditEvent.count({ where: { ...where, actor: 'me' } })).toBe(1);
    await prisma.$disconnect();
  });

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
