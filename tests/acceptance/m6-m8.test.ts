/**
 * Acceptance of milestones 6, 7 and 8 against the original roadmap (docs/acceptance/m6-m8.md).
 *
 * Each test proves one deliverable of the roadmap, end to end with the mock provider. The details are in the
 * test files the audit names.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { architectureViolations, indexCommit } from '@factory/code-index';
import { ArchitecturePolicySchema, DEFAULT_QUALITY, NO_EXTRA } from '@factory/contracts';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import { componentDiagram, entityDiagram, openApi, riskRequirement } from '@factory/domain';
import {
  JobWorker,
  MaintenanceWorkflow,
  ProjectMemory,
  makeEvent,
  type ExecutionReport,
} from '@factory/orchestration';
import { CodexProvider } from '@factory/codex-provider';
import { ContainerLauncher, buildPrompt } from '@factory/provider-sdk';
import type { PullRequestHost } from '@factory/workspace-manager';
import { agentLauncher } from '../../apps/api/src/container.js';
import { architectureGate, runGates, scanInfrastructure, scannerGate } from '@factory/quality-gates';
import { repository } from '../../packages/code-index/test/support.js';
import {
  CORRECT_MATH,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';
import { makeRequest } from '../support/request.js';
import { richDesign, richProduct } from '../support/rich-design.js';
import { gitIn } from '../support/run.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

const harness = () =>
  createHarness({
    implement: () => ({
      edits: [{ path: 'src/math.js', content: CORRECT_MATH }],
      structuredOutput: implReport(),
    }),
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
  });

const memoryOf = (h: Harness) =>
  new ProjectMemory({ store: h.store, service: h.service, bus: h.bus, skillsDir: join(root, 'skills') });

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

  it('skills registry: a contract, a version and validation; starter skills a project can use', async () => {
    const h = await harness();
    const memory = memoryOf(h);
    const { skills, invalid } = await memory.skills(h.projectId);
    expect(invalid).toEqual([]);
    expect(skills.length).toBeGreaterThanOrEqual(8);
    for (const s of skills)
      for (const part of [s.inputs, s.outputs, s.tools, s.validation, s.checksum])
        expect(part.length).toBeGreaterThan(0);
    const k = await memory.importSkill(h.projectId, { id: 'unit-tests', origin: 'factory' }, 'lead');
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    await h.service.runNow(t.id);
    const { executions } = await h.service.taskDetail(t.id);
    for (const e of executions)
      expect(e.contextManifest!.find((m) => m.id === k.id)).toMatchObject({ kind: 'skill', version: 1 });
  });

  it('project memory: what an agent was told stays known; outdated, expired and deleted text is not used', async () => {
    const h = await harness();
    const memory = memoryOf(h);
    const k = await h.service.createKnowledge(
      h.projectId,
      { kind: 'convention', title: 'Rounding', body: 'Round up.', appliesTo: ['src/**'] },
      'lead',
    );
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    await h.service.runNow(t.id);
    const used = (await h.service.taskDetail(t.id)).executions[0]!;
    await h.service.updateKnowledge(
      k.id,
      { body: 'Round down.', appliesTo: ['gone/**'], expiresAt: new Date(0).toISOString() },
      'lead',
    );
    expect(await memory.givenTo(used.id)).toMatchObject([{ version: 1, body: 'Round up.' }]);
    expect((await memory.review(h.projectId))[0]!.reasons).toEqual([
      expect.stringContaining('expired'),
      'no file matches gone/** any more',
    ]);
    expect((await h.service.contextPreview(t.id)).manifest.filter((m) => m.source === 'knowledge')).toEqual(
      [],
    );
    await memory.remove(k.id, 'lead');
    expect(await memory.givenTo(used.id)).toMatchObject([{ title: 'Rounding', body: null }]);
  });

  it('context retrieval: the symbols a task names, who uses them and their tests, with the reason', async () => {
    const h = await harness();
    const t = await h.service.createTask(multiplyTask(h.projectId, { title: 'Change add' }), 'me');
    const { manifest, items } = await h.service.contextPreview(t.id);
    expect(manifest.filter((m) => m.source === 'code').map((m) => [m.title, m.reason])).toEqual([
      ['src/math.js add', 'defines add, which the task names'],
      ['test/add.test.js', 'tests add'],
    ]);
    expect(items.find((i) => i.kind === 'code')).toMatchObject({ trusted: false });
  });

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

  it('AGENTS.md and CLAUDE.md come from one source, as a reviewed change', async () => {
    const h = await harness();
    const memory = memoryOf(h);
    await h.service.createKnowledge(
      h.projectId,
      { kind: 'convention', title: 'Named exports', body: 'No default exports.' },
      'lead',
    );
    const { files } = await memory.instructions(h.projectId);
    expect(files[0]!.content).toContain('No default exports.');
    expect(files[1]!.content).toContain('@AGENTS.md');
    expect(files[1]!.content).not.toContain('No default exports.');
    const t = await memory.proposeInstructions(h.projectId, 'me');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
  });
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
    const git = gitIn(dir);
    await git('init', '-q');
    await git('commit', '-qm', 'base', '--allow-empty');
    const base = await git('rev-parse', 'HEAD');
    writeFileSync(
      join(dir, 'package-lock.json'),
      '{"packages":{"node_modules/lodash":{"version":"4.17.15"}}}',
    );
    await git('add', '.');
    await git('commit', '-qm', 'change');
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
      change: { repoPath: dir, base, head: await git('rev-parse', 'HEAD') },
      scannerCacheDir: rulesCache(),
    });
    expect(results.filter((r) => r.blocking)).toMatchObject([
      { gate: 'E', status: 'FAILED', summary: expect.stringContaining('CVE-2021-23337') },
    ]);
  });

  it('an infrastructure change that hands a container control of its host is stopped', async () => {
    const { change } = await repository(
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
    const { change } = await repository({ 'db.ts': '' }, { 'ui.ts': "import './db';\n" });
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

  // What a hostile agent can reach from there is tested with real containers in agent-sandbox.test.ts.
  it('agent CLIs can run in a container of their own, and then never on the host instead', async () => {
    const h = await harness();
    const launch = (mode: string) =>
      agentLauncher({ FACTORY_AGENT_SANDBOX: mode } as NodeJS.ProcessEnv, h.store, h.bus);
    expect(launch('host')).toBeNull();
    expect(() => launch('contaner')).toThrow(/must be host or container/);
    expect(launch('container')!.description).toContain('software-factory-agent');
    const broken = new ContainerLauncher({
      image: 'x',
      seccompProfile: 'x',
      home: mkdtempSync(join(tmpdir(), 'acceptance-agent-')),
      docker: '/nonexistent/docker',
      ids: { uid: 1000, gid: 1000 }, // CI runs this as root
    });
    const codex = new CodexProvider({ launcher: broken });
    expect(await codex.healthCheck()).toMatchObject({ status: 'unavailable' });
    await expect(broken.open({ provider: 'codex', request: makeRequest(), env: {} })).rejects.toThrow(
      /agent sandbox could not start/,
    );
  });
});

describe('M8 complete lifecycle', () => {
  const designed = async () => {
    const h = await createHarness({
      implement: () => ({}),
      review: () => ({}),
      specify: (req) => ({
        structuredOutput:
          req.role === 'product-manager'
            ? richProduct
            : req.role === 'solution-architect'
              ? richDesign()
              : { verdict: 'sound', summary: 'ok', findings: [], edgeCases: [] },
      }),
    });
    const spec = await h.service.createSpecification(
      { projectId: h.projectId, title: 'Notes', idea: 'Notes' },
      'owner',
    );
    expect((await h.specifications.run(spec.id)).state).toBe('REVIEW_PENDING');
    return { h, spec, design: (await h.service.specificationDetail(spec.id)).design! };
  };

  it('architecture output: diagrams, data model, API contracts, threat model', async () => {
    const { design } = await designed();
    expect(componentDiagram(design, 'containers', 'Notes')).toContain('flowchart');
    expect(entityDiagram(design.dataModel)).toContain('erDiagram');
    expect(openApi('Notes', design.api, design.dataModel)).toMatchObject({
      openapi: expect.stringMatching(/^3\./),
    });
    expect(design.threats.length).toBeGreaterThan(0);
    expect(design.testing).not.toBe('');
  });

  it('product backlog: epics and user stories above tasks, with estimated complexity', async () => {
    const { h, spec, design } = await designed();
    expect(design.stories.length).toBeGreaterThan(0);
    for (const t of design.tasks) {
      expect(design.stories.map((s) => s.id)).toContain(t.storyId);
      expect(t.complexity).toMatchObject({ size: expect.any(String), reason: expect.any(String) });
    }
    const { tasks } = await h.service.approveSpecification(spec.id, 'owner');
    expect(tasks.map((t) => t.task.planRef).sort()).toEqual(design.tasks.map((t) => t.ref).sort());
    const report = await h.service.projectReport(h.projectId);
    expect(report.specifications).toEqual([
      expect.objectContaining({
        key: 'SPEC-001',
        state: 'APPROVED',
        requirements: richProduct.requirements.length,
        endpoints: design.api.length,
        tasks: tasks.length,
      }),
    ]);
    expect(report.decisions).toMatchObject([{ what: 'approved a specification', subject: 'SPEC-001' }]);
  });

  it('CI/CD: a pipeline is generated for a project, and a failing one keeps a task from completing', async () => {
    const h = await harness();
    const t = await h.service.proposePipeline(h.projectId, 'me', { system: 'github-actions' });
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');

    // Merged on the host, but its required check has not passed: the task is not complete.
    let state: 'pending' | 'success' = 'pending';
    const pr = { number: 1, url: 'https://x/1', headSha: null };
    let mergeCommit: string | null = null;
    const now = () => ({ ...pr, mergeCommit, state: mergeCommit ? ('MERGED' as const) : ('OPEN' as const) });
    const host: PullRequestHost = {
      findOpen: async () => null,
      create: async () => now(),
      view: async () => now(),
      checks: async () => [{ name: 'ci', state, url: null }],
      failureLog: async () => null,
    };
    const p = await createHarness({
      implement: () => ({
        edits: [{ path: 'src/math.js', content: CORRECT_MATH }],
        structuredOutput: implReport(),
      }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
      withRemote: true,
      integration: { mode: 'pull-request' },
      pullRequests: host,
    });
    const integration = { mode: 'pull-request', remote: 'origin', draft: true, requiredChecks: ['ci'] };
    await p.service.updateProject(p.projectId, { integration }, 'me');
    const task = await p.service.createTask(multiplyTask(p.projectId), 'me');
    await p.service.runNow(task.id);
    const [a] = await p.service.listApprovals({ taskId: task.id, status: 'pending' });
    await p.service.decideApproval(a!.id, 'approve', 'me', null);
    await p.service.mergeNow(task.id, 'me');
    mergeCommit = await gitIn(p.repo)('rev-parse', 'main');
    await p.service.syncPullRequests();
    expect((await p.service.getTask(task.id)).state).toBe('MERGING');
    state = 'success';
    await p.service.syncPullRequests();
    expect((await p.service.getTask(task.id)).state).toBe('COMPLETED');
  });

  it('release and staging: evidence, approval, health check and automatic way back (gate G)', async () => {
    // The stand-in host keeps what it runs in a file; the second version never becomes healthy.
    const tmp = mkdtempSync(join(tmpdir(), 'acceptance-host-'));
    vi.stubEnv('TMPDIR', tmp);
    let bad = 'none';
    const running = () =>
      (
        JSON.parse(readFileSync(join(tmp, `factory-${h.projectId.slice(0, 8)}-staging.json`), 'utf8')) as {
          running: { version: string } | null;
        }
      ).running?.version;
    const h: Harness = await createHarness({
      implement: () => ({}),
      review: () => ({}),
      delivery: {
        docker: join(root, 'tests/fixtures/scanner-bin/docker'),
        probeEveryMs: 10,
        probe: async () => running() !== bad,
      },
    });
    const commit = async (files: Record<string, string>, message: string) => {
      for (const [p, text] of Object.entries(files)) writeFileSync(join(h.repo, p), text);
      await gitIn(h.repo)('add', '-A');
      await gitIn(h.repo)('commit', '-qm', message);
    };
    await commit({ 'compose.yml': 'services:\n  app:\n    image: app:1\n' }, 'feat: compose');
    await h.service.updateProject(
      h.projectId,
      {
        delivery: {
          build: [],
          artifacts: [],
          environments: [
            {
              name: 'staging',
              kind: 'compose',
              composeFile: 'compose.yml',
              healthUrl: 'http://127.0.0.1:1/health',
              healthTimeoutMs: 1_000,
              dockerContext: '',
              envFile: '',
            },
          ],
        },
      },
      'me',
    );
    const worker = new JobWorker(h.store, h.orchestrator, { owner: 'w', delivery: h.delivery });
    const work = async () => worker.process((await h.store.claimJob('w', 60_000))!);
    const release = async () => {
      const r = await h.delivery.create(h.projectId, 'lead');
      await work();
      const prepared = (await h.store.getRelease(r.id))!;
      expect(prepared.state).toBe('REVIEW_PENDING'); // a person decides
      expect(prepared.changelog).toContain(prepared.version);
      expect(prepared.evidence).toBeTruthy();
      expect(prepared.rollback).not.toBe('');
      expect(JSON.parse(await h.delivery.sbom(r.id))).toMatchObject({ bomFormat: 'CycloneDX' });
      return h.delivery.approve(r.id, 'lead');
    };
    const deploy = async (id: string) => {
      const d = await h.delivery.requestDeployment(id, 'staging', 'lead');
      expect(d.state).toBe('APPROVAL_PENDING');
      await h.delivery.decideDeployment(d.id, 'approve', 'lead', null);
      await work();
      return (await h.store.getDeployment(d.id))!.state;
    };
    const first = await release();
    expect(await deploy(first.id)).toBe('HEALTHY');
    await commit({ 'b.txt': 'b' }, 'fix: b');
    const second = await release();
    bad = second.version;
    expect(await deploy(second.id)).toBe('ROLLED_BACK');
    expect(running()).toBe(first.version);
    const report = await h.service.projectReport(h.projectId);
    expect(report.deployments.map((d) => `${d.version} ${d.state}`).sort()).toEqual(
      [`${first.version} HEALTHY`, `${second.version} ROLLED_BACK`].sort(),
    );
    expect(report.decisions.map((d) => [d.what, d.subject])).toEqual([
      ['changed the project settings', 'delivery'],
      ['approved a release', first.version],
      ['approved a deployment', first.version],
      ['approved a release', second.version],
      ['approved a deployment', second.version],
    ]);
    vi.unstubAllEnvs();
  });

  it('maintenance: a bug fix whose test passes on the old code is refused; workflows have versions', async () => {
    const h = await createHarness({
      implement: (_r, i) => ({
        edits: [
          { path: 'src/math.js', content: `${CORRECT_MATH}// ${i}\n` },
          {
            path: 'test/new.test.js',
            content:
              "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/math.js';\ntest('already right', () => assert.equal(add(1, 2), 3));\n",
          },
        ],
        structuredOutput: { ...implReport(), rootCause: 'unknown' },
      }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
      config: { maxRepairCycles: 0 },
    });
    const maintenance = new MaintenanceWorkflow({
      store: h.store,
      service: h.service,
      artifactRoot: h.artifactRoot,
    });
    const t = await maintenance.start(
      h.projectId,
      { workflow: 'bug-fix', title: 'Add is wrong', description: 'x', allowedPaths: ['src/**', 'test/**'] },
      'me',
    );
    expect(t.workflow).toEqual({ id: 'bug-fix', version: 1 });
    expect((await h.service.runNow(t.id)).state).toBe('BLOCKED');
    expect(JSON.stringify((await h.service.taskDetail(t.id)).gates)).toContain('do not show the bug');
  });
});

/**
 * #82 is proven by a run with the real providers, which a test cannot repeat: it took hours and quota. Claude
 * gave the approvals on the owner's instruction, not the owner (docs/acceptance/reference-app.md).
 * `reference-app.json` is the unedited output of `factory project report --json` for that run. These tests check
 * that the record shows the points of the original prompt (§38); they start no agent.
 */
describe('#82 the reference application, built with Codex and Claude Code (recorded run)', () => {
  const run = JSON.parse(
    readFileSync(join(root, 'tests/acceptance/reference-app.json'), 'utf8'),
  ) as ExecutionReport;
  const total = (count: (t: ExecutionReport['tasks'][number]) => number) =>
    run.tasks.reduce((n, t) => n + count(t), 0);

  it('points 1 to 5: ideas became requirements, architecture, API contracts and a backlog', () => {
    expect(run.specifications.length).toBeGreaterThan(0);
    for (const s of run.specifications) {
      expect(s, s.key).toMatchObject({ state: 'APPROVED' });
      expect(s.requirements, s.key).toBeGreaterThan(0);
      expect(s.decisions, s.key).toBeGreaterThan(0);
    }
    expect(run.specifications.some((s) => s.endpoints > 0)).toBe(true);
    // One task was added by hand, for a vulnerability that the check before the release found.
    expect(run.specifications.reduce((n, s) => n + s.tasks, 0)).toBe(run.tasks.length - 1);
  });

  it('points 7 to 9: both real providers wrote and reviewed code, on several tasks at once', () => {
    expect(new Set(run.usage.map((l) => l.provider))).toEqual(new Set(['codex', 'claude-code']));
    for (const provider of ['codex', 'claude-code'] as const)
      for (const mode of ['implement', 'review'])
        expect(run.usage.find((l) => l.provider === provider && l.mode === mode)?.tokens).toBeGreaterThan(0);
    expect(run.totals.tasksAtOnce).toBeGreaterThan(1);
  });

  it('points 10 to 14: gates, independent review, repairs and a pull request for every task', () => {
    for (const t of run.tasks) {
      expect(t.state, t.key).toBe('COMPLETED');
      expect(t.gates.passed, t.key).toBeGreaterThan(0);
      expect(t.reviewer, t.key).not.toBeNull();
      expect(t.reviewer, t.key).not.toBe(t.implementer);
      expect(t.pullRequest, t.key).toMatch(/\/pull\/\d+$/);
    }
    expect(total((t) => (t.findings.high ?? 0) + (t.findings.medium ?? 0))).toBeGreaterThan(0);
    expect(run.totals.repairs).toBeGreaterThan(0);
    // A gate that never stops anything proves nothing.
    expect(total((t) => t.gates.failed)).toBeGreaterThan(0);
    const approved = run.decisions.filter((d) => d.what === 'approved a change').map((d) => d.subject);
    for (const t of run.tasks) expect(approved, t.key).toContain(t.key);
  });

  it('point 16: a release was approved, and staging was healthy with it', () => {
    const healthy = run.deployments.find((d) => d.environment === 'staging' && d.state === 'HEALTHY');
    // The first try was rejected and has the same version: the readiness check had found a vulnerability.
    expect(run.releases.filter((r) => r.version === healthy?.version).map((r) => r.state)).toContain(
      'RELEASED',
    );
    const decisions = run.decisions.map((d) => d.what);
    expect(decisions).toEqual(expect.arrayContaining(['approved a release', 'approved a deployment']));
  });

  it('point 17: the report gives cost, tokens, time, repairs and every decision', () => {
    expect(run.auditTruncated).toBe(false);
    for (const n of ['costUsd', 'tokens', 'minutes', 'repairs'] as const)
      expect(run.totals[n], n).toBeGreaterThan(0);
    expect(run.decisions.length).toBe(run.totals.decisions);
    for (const d of run.decisions) expect(d.actor).not.toBe('');
  });
});
