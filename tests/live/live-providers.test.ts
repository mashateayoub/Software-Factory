/**
 * LIVE provider smoke tests — consume real Codex / Claude Code quota.
 * Run only with FACTORY_LIVE_TESTS=1 (npm run test:live). Results are recorded in .factory/PROJECT_STATE.md.
 * With FACTORY_AGENT_SANDBOX=container the CLIs run in their own containers, signed in for the factory.
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProviderId } from '@factory/contracts';
import { ClaudeCodeProvider } from '@factory/claude-provider';
import { CodexProvider } from '@factory/codex-provider';
import {
  DEFAULT_ORCHESTRATOR_CONFIG,
  EventBus,
  FactoryService,
  InMemoryFactoryStore,
  Orchestrator,
  ProviderRegistry,
} from '@factory/orchestration';
import { WorkspaceManager, git } from '@factory/workspace-manager';
import { agentLauncher } from '../../apps/api/src/container.js';
import { createTinyRepo } from '../support/harness.js';

const live = process.env.FACTORY_LIVE_TESTS === '1';

async function liveRun(implementer: ProviderId, reviewer: ProviderId) {
  const repo = await createTinyRepo();
  const store = new InMemoryFactoryStore();
  const bus = new EventBus();
  const launcher = agentLauncher(process.env, store, bus);
  const where = launcher ? { launcher } : {};
  const providers = new ProviderRegistry([new CodexProvider(where), new ClaudeCodeProvider(where)]);
  for (const p of [implementer, reviewer]) {
    const health = await providers.health(p);
    if (health.status !== 'healthy') throw new Error(`${p}: ${health.detail}`);
  }
  const orchestrator = new Orchestrator({
    store,
    providers,
    bus,
    workspaces: new WorkspaceManager(mkdtempSync(join(tmpdir(), 'live-ws-'))),
    artifactRoot: mkdtempSync(join(tmpdir(), 'live-art-')),
    config: {
      ...DEFAULT_ORCHESTRATOR_CONFIG,
      providerPreference: ['codex', 'claude-code'],
      executionTimeoutMs: 10 * 60_000,
      maxBudgetUsdPerExecution: 0.5,
      maxRepairCycles: 1,
    },
  });
  const service = new FactoryService(store, orchestrator, providers, bus);
  const project = await service.createProject(
    {
      name: `live ${implementer}`,
      repositoryPath: repo,
      gates: [{ gate: 'D', name: 'node-test', argv: ['node', '--test'], timeoutMs: 120_000 }],
    },
    'live-test',
  );
  const task = await service.createTask(
    {
      projectId: project.id,
      title: 'Add multiply',
      objective:
        'Add an exported function multiply(a, b) returning the product to src/math.js, and add test/multiply.test.js using node:test that checks multiply(2,3)===6 and multiply(-2,4)===-8.',
      acceptanceCriteria: ['multiply(2,3) === 6', 'multiply(-2,4) === -8', '`node --test` passes'],
      allowedPaths: ['src/**', 'test/**'],
      implementerProvider: implementer,
      reviewerProvider: reviewer,
    },
    'live-test',
  );
  const done = await service.runNow(task.id);
  const detail = await service.taskDetail(task.id);
  const summary = {
    where: launcher?.description ?? 'host',
    implementer,
    reviewer,
    state: done.state,
    cycles: done.reviewCycles,
    executions: detail.executions.map((e) => ({
      provider: e.provider,
      version: e.providerVersion,
      mode: e.mode,
      status: e.status,
      usage: e.result?.usage,
      error: e.result?.error ?? null,
      eventTypes: [
        ...new Set(
          readFileSync(e.eventsArtifact!, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l).type as string),
        ),
      ],
    })),
    gates: detail.gates.map((g) => `${g.cycle}:${g.result.gate}:${g.result.status}`),
    reviews: detail.reviews.map((r) => ({
      verdict: r.review.verdict,
      findings: r.review.findings.map((f) => `${f.severity} ${f.file}: ${f.description}`),
    })),
    diffStat: done.branch
      ? (await git(repo, ['diff', '--stat', `${done.baselineSha}..${done.branch}`])).stdout.trim()
      : null,
  };
  console.log(`LIVE_RESULT ${JSON.stringify(summary)}`);
  return { done, detail, summary };
}

describe.skipIf(!live)('live providers (opt-in, consumes quota)', () => {
  it(
    'Codex implements → Claude Code reviews',
    async () => {
      const { done, detail } = await liveRun('codex', 'claude-code');
      expect(detail.executions.length).toBeGreaterThanOrEqual(2);
      expect(detail.executions.some((e) => e.provider === 'codex' && e.mode === 'implement')).toBe(true);
      expect(detail.executions.some((e) => e.provider === 'claude-code' && e.mode === 'review')).toBe(true);
      expect(['APPROVAL_PENDING', 'BLOCKED']).toContain(done.state); // BLOCKED = reviewer kept requesting changes (still a valid outcome)
    },
    25 * 60_000,
  );

  it(
    'Codex alone: implements, and another session of it reviews',
    async () => {
      const { done, detail } = await liveRun('codex', 'codex');
      expect(detail.executions.map((e) => `${e.provider} ${e.mode} ${e.status}`)).toEqual(
        expect.arrayContaining(['codex implement succeeded', 'codex review succeeded']),
      );
      expect(['APPROVAL_PENDING', 'BLOCKED']).toContain(done.state);
    },
    25 * 60_000,
  );

  it(
    'Claude Code implements → Codex reviews',
    async () => {
      const { done, detail } = await liveRun('claude-code', 'codex');
      expect(detail.executions.some((e) => e.provider === 'claude-code' && e.mode === 'implement')).toBe(
        true,
      );
      expect(detail.executions.some((e) => e.provider === 'codex' && e.mode === 'review')).toBe(true);
      expect(['APPROVAL_PENDING', 'BLOCKED']).toContain(done.state);
    },
    25 * 60_000,
  );
});
