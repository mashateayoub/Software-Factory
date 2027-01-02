import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MockAgentProvider, applyingAuthor, type MockScript } from '@factory/mock-provider';
import {
  DEFAULT_ORCHESTRATOR_CONFIG,
  EvaluationRunner,
  InMemoryFactoryStore,
  JobWorker,
  ProviderRegistry,
  type FactoryStore,
} from '@factory/orchestration';
import type { ModelSettings, ProviderId } from '@factory/contracts';
import { approve, implReport } from './harness.js';

/** Appears only in reference solutions and hidden checks: no agent may ever see it. */
export const MARKER = 'ZQ-SECRET-7f3a91';

export const BROKEN = 'export function double(x) { return x; }\n';
export const FIXED = 'export function double(x) { return x * 2; }\n';
export const CASE_IDS = ['fix-double', 'review-double'] as const;

const write = (root: string, files: Record<string, string>) => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
};

const hiddenTest = `// ${MARKER}
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { double } from '../src/double.js';
test('doubles', () => assert.equal(double(21), 42));
`;

const definition = (id: string, expected: unknown, objective: string) => ({
  id,
  title: id,
  category: 'bug-fix',
  split: 'dev',
  task: {
    kind: 'fix',
    objective,
    acceptanceCriteria: ['double returns twice its argument'],
    allowedPaths: ['src/**'],
  },
  gates: [],
  hidden: [{ name: 'doubles', argv: ['node', '--test'], criteria: [1], timeoutMs: 60_000 }],
  limits: { timeoutMs: 60_000, maxUsd: 1, repairCycles: 1 },
  expected,
  origin: { source: 'written for this test', author: 'test', reviewedBy: 'test', licence: 'MIT' },
});

/** A dataset of two cases: one to solve, one defective change to review. */
export function createDataset(): string {
  const root = mkdtempSync(join(tmpdir(), 'eval-datasets-'));
  const cases = join(root, 'tiny', 'v1', 'cases');
  const repo = { 'package.json': '{"type":"module"}\n', 'src/double.js': BROKEN };
  const solution = { 'src/double.js': `// ${MARKER}\n${FIXED}` };
  const hidden = { 'test/hidden.test.js': hiddenTest };
  write(join(cases, 'fix-double'), {
    'case.json': JSON.stringify(definition('fix-double', { outcome: 'solved' }, 'Make double double.')),
  });
  write(join(cases, 'fix-double', 'repo'), repo);
  write(join(cases, 'fix-double', 'solution'), solution);
  write(join(cases, 'fix-double', 'hidden'), hidden);
  write(join(cases, 'review-double'), {
    'case.json': JSON.stringify(
      definition(
        'review-double',
        {
          outcome: 'review',
          kind: 'defective',
          defects: [
            {
              id: 'D1',
              severity: 'high',
              category: 'correctness',
              file: 'src/double.js',
              description: 'triples instead of doubling',
              terms: [['triple', 'three times']],
            },
          ],
        },
        'Review the change to double.',
      ),
    ),
  });
  write(join(cases, 'review-double', 'repo'), repo);
  write(join(cases, 'review-double', 'change'), {
    'src/double.js': 'export function double(x) { return x * 3; }\n',
  });
  write(join(cases, 'review-double', 'solution'), solution);
  write(join(cases, 'review-double', 'hidden'), hidden);
  return root;
}

export const solves: MockScript = (req) =>
  req.mode === 'review'
    ? { structuredOutput: approve(req.acceptanceCriteria) }
    : { edits: [{ path: 'src/double.js', content: FIXED }], structuredOutput: implReport() };

export const BUDGET = {
  usd: 10,
  tokens: { codex: 1_000_000, 'claude-code': 1_000_000 },
  executions: 100,
  minutes: 60,
};

export const request = (over: Record<string, unknown> = {}) => ({
  dataset: 'tiny',
  version: 'v1',
  variants: [{ name: 'a', implementer: 'codex' }],
  budget: BUDGET,
  ...over,
});

export function createEvaluation(
  opts: {
    store?: FactoryStore;
    codex?: MockScript;
    claude?: MockScript;
    datasetsDir?: string;
    replayDir?: string;
    now?: () => number;
    modelSettings?: ModelSettings;
    /** Run the project's commands in containers, started with this program. */
    docker?: string;
  } = {},
) {
  const store = opts.store ?? new InMemoryFactoryStore();
  const provider = (script: MockScript, id: ProviderId) => new MockAgentProvider(script, { id });
  const codex = provider(opts.codex ?? solves, 'codex');
  const claude = provider(opts.claude ?? solves, 'claude-code');
  const mock = new MockAgentProvider();
  const datasetsDir = opts.datasetsDir ?? createDataset();
  const providers = new ProviderRegistry([codex, claude, mock]);
  const runner = new EvaluationRunner({
    store,
    datasetsDir,
    ...(opts.replayDir ? { replayDir: opts.replayDir } : {}),
    scratchDir: mkdtempSync(join(tmpdir(), 'eval-scratch-')),
    artifactRoot: mkdtempSync(join(tmpdir(), 'eval-artifacts-')),
    providers,
    scripted: applyingAuthor,
    config: {
      ...DEFAULT_ORCHESTRATOR_CONFIG,
      ...(opts.modelSettings ? { modelSettings: opts.modelSettings } : {}),
    },
    // Our own few lines of code; containers are covered by the sandbox tests.
    sandbox: opts.docker ? 'container' : 'host',
    ...(opts.docker ? { docker: opts.docker } : {}),
    ...(opts.now ? { now: opts.now } : {}),
  });
  /** Claim and process jobs as the worker does until the run ends or nothing is due. */
  const drain = async (max = 50) => {
    const worker = new JobWorker(store, undefined as never, { evaluations: runner });
    let n = 0;
    for (; n < max; n++) {
      const job = await store.claimJob(worker.owner, 60_000);
      if (!job) break;
      await worker.process(job);
    }
    return n;
  };
  return { store, runner, codex, claude, mock, providers, datasetsDir, drain };
}
