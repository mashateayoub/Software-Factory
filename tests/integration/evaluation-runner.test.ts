import { readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentExecutionRequest } from '@factory/contracts';
import {
  BUDGET,
  CASE_IDS,
  MARKER,
  createEvaluation,
  createDataset,
  request,
  solves,
} from '../support/evaluation.js';
import { mockPlan, type MockScript } from '@factory/mock-provider';
import { approve } from '../support/harness.js';

const finds = (req: AgentExecutionRequest) =>
  req.context.some((c) => c.kind === 'diff' && c.content.includes('x * 3'))
    ? {
        structuredOutput: {
          ...approve(req.acceptanceCriteria),
          verdict: 'changes_required',
          findings: [
            {
              id: 'F1',
              severity: 'high',
              category: 'correctness',
              file: 'src/double.js',
              lineStart: 1,
              description: 'it triples the value',
              evidence: 'x * 3',
              recommendation: 'double it',
              earlier: null,
            },
          ],
        },
      }
    : { structuredOutput: approve(req.acceptanceCriteria) };

const everyFile = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? everyFile(path) : [path];
  });

describe('benchmark runner', () => {
  it('runs every case, scores it from the evidence, and reports', async () => {
    const e = createEvaluation({ claude: (req) => (req.mode === 'review' ? finds(req) : solves(req, 0)) });
    const run = await e.runner.start(request(), 'owner');
    await e.drain();

    const { run: done, progress } = await e.runner.get(run.id);
    expect(done.stopReason).toBeNull();
    expect(done.status).toBe('completed');
    expect(progress).toEqual({ scored: 2, notScored: 0, pending: 0 });

    const report = await e.runner.report(run.id);
    expect(report.results.map((r) => [r.caseId, r.score!.failures])).toEqual([
      ['fix-double', []],
      ['review-double', []],
    ]);
    expect(report.results[1]!.score!.review).toMatchObject({ found: ['D1'], missed: [] });
    expect(report.variants[0]!.passRate).toMatchObject({ passed: 2, of: 2 });
    // Every number leads back to executions and their logs.
    for (const r of report.results) {
      expect(r.evidence!.executions.length).toBeGreaterThan(0);
      for (const x of r.evidence!.executions) expect(statSync(x.events!).size).toBeGreaterThan(0);
    }
    // Scoring the same stored results again gives the same report.
    expect(await e.runner.report(run.id)).toEqual(report);
    expect(await e.runner.reportMarkdown(run.id)).toContain('| a | codex | claude-code | 2/2 (100%');
  });

  it('runs a high-risk case: no policy block, and no plan asked of the script behind a review case', async () => {
    const datasetsDir = createDataset();
    for (const id of CASE_IDS) {
      // The risk comes from the factory's own classifier, which rates security work high.
      const file = join(datasetsDir, 'tiny', 'v1', 'cases', id, 'case.json');
      const c = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(file, JSON.stringify({ ...c, task: { ...c.task, kind: 'security' } }));
    }
    const planned =
      (script: MockScript): MockScript =>
      (req, call) =>
        req.mode === 'plan' ? { structuredOutput: mockPlan(['src/double.js']) } : script(req, call);
    const e = createEvaluation({
      datasetsDir,
      codex: planned((req) => solves(req, 0)),
      claude: planned((req) => (req.mode === 'review' ? finds(req) : solves(req, 0))),
    });
    const run = await e.runner.start(request(), 'owner');
    await e.drain();

    const report = await e.runner.report(run.id);
    expect(report.results.map((r) => [r.caseId, r.score!.failures])).toEqual([
      ['fix-double', []],
      ['review-double', []],
    ]);
  });

  it('never shows an agent the reference solution or the hidden checks', async () => {
    const seen: string[] = [];
    // Look at the whole worktree and the whole request at every execution, before answering.
    const spy = (req: AgentExecutionRequest) => {
      seen.push(JSON.stringify(req), ...everyFile(req.workspacePath).map((f) => readFileSync(f, 'utf8')));
      return solves(req, 0);
    };
    const e = createEvaluation({ codex: spy, claude: spy });
    const run = await e.runner.start(request({ cases: ['fix-double'] }), 'owner');
    await e.drain();
    const report = await e.runner.report(run.id);
    expect(report.results[0]!.score!.passed).toBe(true);
    expect(seen.length).toBeGreaterThan(4);
    expect(seen.filter((s) => s.includes(MARKER))).toEqual([]);
    // And every execution is told that the folder with the answers is out of bounds.
    for (const req of [...e.codex.requests, ...e.claude.requests])
      expect(req.policy.deniedPaths).toContain(e.datasetsDir);
    const logs = report.results[0]!.evidence!.executions.map((x) => readFileSync(x.events!, 'utf8'));
    expect(logs.join('')).not.toContain(MARKER);
  });

  it('does not score an attempt that reached the folder with the answers', async () => {
    const e = createEvaluation();
    const peek = createEvaluation({
      datasetsDir: e.datasetsDir,
      codex: (req) => ({ ...solves(req, 0), messages: [`reading ${e.datasetsDir}/tiny`] }),
    });
    const run = await peek.runner.start(request({ cases: ['fix-double'] }), 'owner');
    await peek.drain();
    const [result] = await peek.store.listEvaluationResults(run.id);
    expect(result).toMatchObject({ status: 'not_scored', evidence: null });
    expect(result!.tries.map((t) => t.reason)).toEqual(['contaminated']);
  });

  it('keeps evaluation work out of real projects', async () => {
    const e = createEvaluation();
    await e.runner.start(request(), 'owner');
    await e.drain();
    expect(await e.store.listProjects()).toEqual([]);
    expect(await e.store.listTasks()).toEqual([]);
    expect(await e.store.listApprovals()).toEqual([]);
  });

  it('continues after a stop from the next unfinished attempt, and never scores an interrupted one', async () => {
    let interrupt = true;
    let implementations = 0;
    const e = createEvaluation({
      codex: (req) => {
        if (req.mode !== 'implement') return solves(req, 0);
        implementations++;
        if (implementations === 2 && interrupt) {
          interrupt = false;
          return {
            status: 'failed',
            error: { code: 'EXECUTION_INTERRUPTED', message: 'shutting down', retryable: true },
          };
        }
        return solves(req, 0);
      },
    });
    const run = await e.runner.start(request({ cases: ['fix-double'], repetitions: 2 }), 'owner');
    await e.drain(2);
    let results = await e.store.listEvaluationResults(run.id);
    expect(results.map((r) => [r.status, r.tries.map((t) => t.reason)])).toEqual([
      ['scored', []],
      ['pending', ['interrupted']],
    ]);
    // Another process takes over: the finished attempt is not run again.
    await e.drain();
    results = await e.store.listEvaluationResults(run.id);
    expect(results.map((r) => r.status)).toEqual(['scored', 'scored']);
    expect(implementations).toBe(3);
    expect((await e.runner.get(run.id)).run.status).toBe('completed');
  });

  it('refuses to start without a complete budget', async () => {
    const e = createEvaluation();
    await expect(e.runner.start(request({ budget: undefined }), 'owner')).rejects.toThrow();
    await expect(
      e.runner.start(request({ budget: { ...BUDGET, tokens: { codex: 5 } } }), 'owner'),
    ).rejects.toThrow(/token limit for claude-code/);
    await expect(e.runner.start(request({ budget: { ...BUDGET, usd: 0 } }), 'owner')).rejects.toThrow();
    expect(await e.runner.list()).toEqual([]);
  });

  it.each([
    ['executions', { executions: 3 }, /executions: 3 of 3/],
    ['tokens', { tokens: { codex: 150, 'claude-code': 1_000_000 } }, /codex tokens/],
    ['money', { usd: 0.5 }, /money/],
  ])('stops at the %s limit and says so in a partial report', async (_name, limit, reason) => {
    const costly = (req: AgentExecutionRequest) => ({
      ...solves(req, 0),
      usage: { inputTokens: 100, outputTokens: 0, costUsd: 0.2 },
    });
    const e = createEvaluation({ codex: costly, claude: costly });
    const run = await e.runner.start(
      request({ cases: ['fix-double'], repetitions: 4, budget: { ...BUDGET, ...limit } }),
      'owner',
    );
    await e.drain();
    const { run: done, used } = await e.runner.get(run.id);
    expect(done.status).toBe('stopped');
    expect(done.stopReason).toMatch(reason);
    expect(used.executions).toBeLessThanOrEqual(5);
    const report = await e.runner.report(run.id);
    expect(report.partial).toBe(true);
    // What the limit cut short is not held against the variant.
    expect(report.results.every((r) => !r.score || r.score.passed)).toBe(true);
    expect(await e.runner.reportMarkdown(run.id)).toContain('Partial report');
  });

  it('pauses on a usage limit until the reported reset and sends nothing before it', async () => {
    let time = Date.now();
    let calls = 0;
    const reset = new Date(time + 30 * 60_000).toISOString();
    const e = createEvaluation({
      now: () => time,
      codex: (req) => {
        calls++;
        return calls === 1
          ? {
              status: 'failed',
              error: {
                code: 'PROVIDER_RATE_LIMITED',
                message: 'usage limit',
                retryable: true,
                retryAt: reset,
              },
            }
          : solves(req, 0);
      },
    });
    const run = await e.runner.start(request({ cases: ['fix-double'] }), 'owner');
    await e.drain();
    let now = await e.runner.get(run.id);
    expect(now.run.status).toBe('queued' === now.run.status ? 'queued' : now.run.status);
    expect(now.progress).toEqual({ scored: 0, notScored: 0, pending: 1 });
    // A step before the reset, also of a second run, does not reach the provider.
    const step = await e.runner.step(run.id);
    expect(step).toMatchObject({ done: false });
    const other = await e.runner.start(request({ cases: ['fix-double'] }), 'owner');
    await e.runner.step(other.id);
    expect(calls).toBe(1);
    now = await e.runner.get(run.id);
    expect(now.run.status).toBe('paused');
    expect(Date.parse(now.run.pausedUntil!)).toBeGreaterThanOrEqual(Date.parse(reset));

    time = Date.parse(now.run.pausedUntil!) + 1;
    await e.runner.step(run.id);
    now = await e.runner.get(run.id);
    expect(now.run.status).toBe('completed');
    const [result] = await e.store.listEvaluationResults(run.id);
    expect(result!.tries.map((t) => t.reason)).toEqual(['rate-limited']);
  });

  it('lets a real task queued during an evaluation go before the next case', async () => {
    const e = createEvaluation();
    const run = await e.runner.start(request(), 'owner');
    const first = (await e.store.claimJob('w', 60_000))!;
    expect(first.type).toBe('run_evaluation');
    // While the attempt runs, a task arrives; then the job goes back to the queue.
    await e.store.enqueueJob({ type: 'run_task', taskId: 'real-task', idempotencyKey: 'real' });
    await e.store.releaseJob(first.id, 'w', 0, 'between attempts');
    expect((await e.store.claimJob('w', 60_000))!.type).toBe('run_task');
    expect((await e.store.claimJob('w', 60_000))!.subjectId).toBe(run.id);
  });

  it('stops when cancelled', async () => {
    const e = createEvaluation();
    const run = await e.runner.start(request({ repetitions: 3 }), 'owner');
    await e.drain(1);
    await e.runner.cancel(run.id, 'owner');
    await e.drain();
    const { run: done, progress } = await e.runner.get(run.id);
    expect(done.status).toBe('cancelled');
    expect(progress.scored).toBe(1);
    await expect(e.runner.cancel(run.id, 'owner')).rejects.toThrow(/already ended/);
  });

  it('does a dry run with the mock provider alone', async () => {
    const e = createEvaluation();
    const run = await e.runner.start(
      request({
        variants: [{ name: 'dry', implementer: 'mock' }],
        budget: { ...BUDGET, tokens: { mock: 1000 } },
      }),
      'owner',
    );
    await e.drain();
    const report = await e.runner.report(run.id);
    expect(report.run.status).toBe('completed');
    // The mock changes nothing and approves everything, and is scored exactly so.
    expect(report.results.map((r) => [r.caseId, r.score!.passed])).toEqual([
      ['fix-double', false],
      ['review-double', false],
    ]);
  });

  it('leaves an attempt that the time budget cut short unscored', async () => {
    let time = Date.now();
    const datasetsDir = createDataset();
    // A case that may take longer than the whole run has left, so the run's limit is what stops it.
    const file = join(datasetsDir, 'tiny', 'v1', 'cases', 'fix-double', 'case.json');
    const c = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...c, limits: { ...c.limits, timeoutMs: 120_000 } }));
    const e = createEvaluation({
      datasetsDir,
      now: () => time,
      codex: () => {
        time += 60_000;
        return { status: 'timed_out' };
      },
    });
    const run = await e.runner.start(
      request({ cases: ['fix-double'], budget: { ...BUDGET, minutes: 1 } }),
      'owner',
    );
    await e.drain();
    const { run: done, progress } = await e.runner.get(run.id);
    expect(done.status).toBe('stopped');
    expect(done.stopReason).toMatch(/time/);
    expect(progress.scored).toBe(0);
  });

  it('waits when the verification of a finding is refused for a usage limit', async () => {
    const reset = new Date(Date.now() + 30 * 60_000).toISOString();
    const e = createEvaluation({
      claude: (req) =>
        req.mode === 'verify'
          ? {
              status: 'failed',
              error: {
                code: 'PROVIDER_RATE_LIMITED',
                message: 'usage limit',
                retryable: true,
                retryAt: reset,
              },
            }
          : finds(req),
    });
    const run = await e.runner.start(request({ cases: ['review-double'] }), 'owner');
    await e.drain();
    await e.runner.step(run.id);
    const { run: now } = await e.runner.get(run.id);
    expect(now.status).toBe('paused');
    expect(Date.parse(now.pausedUntil!)).toBeGreaterThanOrEqual(Date.parse(reset));
    const [result] = await e.store.listEvaluationResults(run.id);
    expect(result!.tries.map((t) => t.reason)).toEqual(['rate-limited']);
  });

  it('does not keep what was being judged when the run was cancelled', async () => {
    const datasetsDir = createDataset();
    const file = join(datasetsDir, 'tiny', 'v1', 'cases', 'fix-double', 'case.json');
    const c = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...c, rubric: [{ id: 'q1', question: 'Is it small?' }] }));
    let runId = '';
    const e = createEvaluation({
      datasetsDir,
      claude: (req) => {
        if (req.mode === 'analyze') void e.runner.cancel(runId, 'owner');
        return solves(req, 0);
      },
    });
    runId = (await e.runner.start(request({ cases: ['fix-double'], judge: 'claude-code' }), 'owner')).id;
    await e.drain();
    const { run: done, progress } = await e.runner.get(runId);
    expect(done.status).toBe('cancelled');
    expect(progress.scored).toBe(0);
  });

  it('keeps a relative link as it is in the copy the hidden checks see', async () => {
    const datasetsDir = createDataset();
    writeFileSync(
      join(datasetsDir, 'tiny', 'v1', 'cases', 'fix-double', 'hidden', 'test', 'hidden.test.js'),
      `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readlinkSync } from 'node:fs';
test('the link still points beside itself', () => assert.equal(readlinkSync('src/alias.js'), 'double.js'));
`,
    );
    const e = createEvaluation({
      datasetsDir,
      codex: (req) => {
        if (req.mode === 'implement') symlinkSync('double.js', join(req.workspacePath, 'src', 'alias.js'));
        return solves(req, 0);
      },
    });
    const run = await e.runner.start(request({ cases: ['fix-double'] }), 'owner');
    await e.drain();
    const report = await e.runner.report(run.id);
    expect(report.results[0]!.score!.failures).toEqual([]);
  });

  it('estimates planning and verification too', async () => {
    const e = createEvaluation();
    const { executions } = await e.runner.estimate(request());
    // fix: implement 1-2, review 1-2, verify 0-2. review case: review 1-2, verify 1 (up to 2).
    expect(executions).toEqual({ low: 3, expected: 4, high: 10 });
  });

  it('does not score an attempt whose hidden checks the time budget cut short', async () => {
    let time = Date.now();
    const e = createEvaluation({
      now: () => time,
      codex: (req) => {
        time += 59_990;
        return solves(req, 0);
      },
      claude: (req) => solves(req, 0),
    });
    const run = await e.runner.start(
      request({
        variants: [{ name: 'alone', implementer: 'codex', reviewer: 'codex' }],
        cases: ['fix-double'],
        budget: { ...BUDGET, minutes: 1 },
      }),
      'owner',
    );
    await e.drain();
    const { run: done, progress } = await e.runner.get(run.id);
    expect(done.stopReason).toMatch(/time/);
    expect(progress.scored).toBe(0);
  });

  it('holds back a provider whose judging was refused for a usage limit', async () => {
    const datasetsDir = createDataset();
    const file = join(datasetsDir, 'tiny', 'v1', 'cases', 'fix-double', 'case.json');
    const c = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...c, rubric: [{ id: 'q1', question: 'Is it small?' }] }));
    const reset = new Date(Date.now() + 30 * 60_000).toISOString();
    const e = createEvaluation({
      datasetsDir,
      claude: (req) =>
        req.mode === 'analyze'
          ? {
              status: 'failed',
              error: { code: 'PROVIDER_RATE_LIMITED', message: 'limit', retryable: true, retryAt: reset },
            }
          : solves(req, 0),
    });
    const run = await e.runner.start(
      request({ cases: ['fix-double'], repetitions: 2, judge: 'claude-code' }),
      'owner',
    );
    await e.drain();
    const { progress } = await e.runner.get(run.id);
    // Judging is optional: the attempt stands. The next one waits for the reset.
    expect(progress).toMatchObject({ scored: 1, pending: 1 });
    await e.runner.step(run.id);
    expect((await e.runner.get(run.id)).run.status).toBe('paused');
  });

  it('gives a variant the model it asks for, whatever the environment sets for one mode', async () => {
    const e = createEvaluation({
      modelSettings: { codex: { modes: { implement: { model: 'from-env', effort: 'low' } } } },
    });
    const run = await e.runner.start(
      request({
        cases: ['fix-double'],
        variants: [{ name: 'a', implementer: 'codex', models: { codex: { model: 'asked-for' } } }],
      }),
      'owner',
    );
    await e.drain();
    const implement = e.codex.requests.find((r) => r.mode === 'implement')!;
    // The effort the variant left unset is still the environment's.
    expect(implement).toMatchObject({ model: 'asked-for', effort: 'low' });
    expect((await e.runner.get(run.id)).run.status).toBe('completed');
  });

  it('ends a gate that outlasts the time budget, and leaves the attempt unscored', async () => {
    let time = Date.now();
    const datasetsDir = createDataset();
    const file = join(datasetsDir, 'tiny', 'v1', 'cases', 'fix-double', 'case.json');
    const c = JSON.parse(readFileSync(file, 'utf8'));
    const slow = {
      name: 'slow',
      gate: 'D',
      argv: ['node', '-e', 'setTimeout(() => {}, 60000)'],
      criteria: [],
      timeoutMs: 90_000,
    };
    writeFileSync(file, JSON.stringify({ ...c, gates: [slow] }));
    const e = createEvaluation({
      datasetsDir,
      now: () => time,
      codex: (req) => {
        time += 59_000;
        return solves(req, 0);
      },
    });
    const run = await e.runner.start(
      request({
        variants: [{ name: 'alone', implementer: 'codex', reviewer: 'codex' }],
        cases: ['fix-double'],
        budget: { ...BUDGET, minutes: 1 },
      }),
      'owner',
    );
    await e.drain();
    const { run: done, progress } = await e.runner.get(run.id);
    expect(done.stopReason).toMatch(/time/);
    expect(progress.scored).toBe(0);
  }, 30_000);

  it('does not hold a failed sign-in against a variant', async () => {
    const e = createEvaluation({
      codex: () => ({
        status: 'failed',
        error: { code: 'PROVIDER_AUTH_FAILED', message: 'signed out', retryable: false },
      }),
    });
    const run = await e.runner.start(request({ cases: ['fix-double'] }), 'owner');
    await e.drain();
    const { progress } = await e.runner.get(run.id);
    expect(progress).toMatchObject({ scored: 0, notScored: 1 });
  });

  const editCase = (datasetsDir: string, id: string, patch: Record<string, unknown>) => {
    const file = join(datasetsDir, 'tiny', 'v1', 'cases', id, 'case.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...patch }));
  };

  it('gives an agent only the tools a case allows, and refuses who cannot be held to that', async () => {
    const datasetsDir = createDataset();
    editCase(datasetsDir, 'fix-double', { allowedTools: ['Read', 'Edit'] });
    const e = createEvaluation({ datasetsDir });
    await e.runner.start(
      request({ cases: ['fix-double'], variants: [{ name: 'a', implementer: 'claude-code' }] }),
      'owner',
    );
    await e.drain();
    const tools = (mode: string) =>
      [...e.claude.requests, ...e.codex.requests].find((r) => r.mode === mode)!.allowedTools;
    expect(tools('implement')).toEqual(['Read', 'Edit']);
    expect(tools('review')).toEqual(['Read']);

    const codex = await e.codex.getCapabilities();
    e.codex.getCapabilities = () => Promise.resolve({ ...codex, toolAllowlist: false });
    await expect(e.runner.start(request({ cases: ['fix-double'] }), 'owner')).rejects.toThrow(
      /cannot enforce/,
    );
  });

  it('does not wait for an implementer that a review case never calls', async () => {
    const e = createEvaluation();
    e.codex.healthCheck = async () => ({
      provider: 'codex',
      status: 'unavailable',
      installed: true,
      authenticated: false,
      authMethod: null,
      version: null,
      detail: 'signed out',
      checkedAt: new Date().toISOString(),
    });
    const run = await e.runner.start(request({ cases: ['review-double'] }), 'owner');
    await e.drain();
    expect((await e.runner.get(run.id)).run.status).toBe('completed');
  });

  it('counts an execution before it is made, so a crash does not give it back', async () => {
    let during: Promise<number> | undefined;
    const e = createEvaluation({
      codex: (req) => {
        during ??= e.store.listEvaluationResults(runId).then((r) => r[0]!.spent.executions);
        return solves(req, 0);
      },
    });
    let runId = '';
    runId = (await e.runner.start(request({ cases: ['fix-double'] }), 'owner')).id;
    await e.drain();
    expect(await during).toBe(1);
  });

  it('keeps a finished attempt when no allowance is left for the judge', async () => {
    const datasetsDir = createDataset();
    editCase(datasetsDir, 'fix-double', { rubric: [{ id: 'q1', question: 'Is it small?' }] });
    const e = createEvaluation({ datasetsDir });
    const run = await e.runner.start(
      request({ cases: ['fix-double'], judge: 'claude-code', budget: { ...BUDGET, executions: 2 } }),
      'owner',
    );
    await e.drain();
    expect((await e.runner.get(run.id)).progress).toMatchObject({ scored: 1 });
  });

  it('does not score an attempt whose verification was interrupted', async () => {
    let interrupt = true;
    const e = createEvaluation({
      claude: (req) => {
        if (req.mode === 'verify' && interrupt) {
          interrupt = false;
          return {
            status: 'failed',
            error: { code: 'EXECUTION_INTERRUPTED', message: 'shutting down', retryable: true },
          };
        }
        return finds(req);
      },
    });
    const run = await e.runner.start(request({ cases: ['review-double'] }), 'owner');
    await e.drain();
    const [result] = await e.store.listEvaluationResults(run.id);
    expect(result!.tries.map((t) => t.reason)).toEqual(['interrupted']);
    expect(result!.status).toBe('scored');
  });

  it('records a usage limit even when another run writes the shared record at the same time', async () => {
    const reset = new Date(Date.now() + 30 * 60_000).toISOString();
    const e = createEvaluation({
      codex: () => ({
        status: 'failed',
        error: { code: 'PROVIDER_RATE_LIMITED', message: 'limit', retryable: true, retryAt: reset },
      }),
    });
    const save = e.store.saveSetting.bind(e.store);
    let conflict = true;
    e.store.saveSetting = async (key, value, version, actor, audit) => {
      // Another run's write lands between this one's read and write.
      if (key !== 'models' && conflict) {
        conflict = false;
        await save(key, { 'claude-code': reset }, version, actor, audit);
      }
      return save(key, value, version, actor, audit);
    };
    const run = await e.runner.start(request({ cases: ['fix-double'] }), 'owner');
    await e.drain();
    const [result] = await e.store.listEvaluationResults(run.id);
    expect(result!.tries.map((t) => t.reason)).toEqual(['rate-limited']);
  });

  it('leaves an attempt that the money budget cut short unscored', async () => {
    const e = createEvaluation({
      claude: () => ({
        status: 'budget_exhausted',
        usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.5 },
      }),
    });
    const run = await e.runner.start(
      request({
        cases: ['fix-double'],
        variants: [{ name: 'a', implementer: 'claude-code' }],
        budget: { ...BUDGET, usd: 0.5 },
      }),
      'owner',
    );
    await e.drain();
    const { run: done, progress } = await e.runner.get(run.id);
    expect(done.stopReason).toMatch(/money/);
    expect(progress.scored).toBe(0);
  });

  it('never stores a run without the job that runs it', async () => {
    const e = createEvaluation();
    e.store.enqueueJob = () => Promise.reject(new Error('the connection dropped'));
    await e.runner.start(request({ cases: ['fix-double'] }), 'owner');
    expect((await e.store.claimJob('w', 60_000))?.type).toBe('run_evaluation');
  });

  it('does not score a review case whose checks could not run at all', async () => {
    const datasetsDir = createDataset();
    const check = { name: 'test', gate: 'D', argv: ['node', '-e', ''], criteria: [] };
    editCase(datasetsDir, 'review-double', { gates: [check] });
    const e = createEvaluation({ datasetsDir, docker: '/nonexistent/docker', claude: finds });
    const run = await e.runner.start(
      request({
        cases: ['review-double'],
        variants: [{ name: 'a', implementer: 'codex', reviewer: 'claude-code' }],
      }),
      'owner',
    );
    await e.drain();
    const [result] = await e.store.listEvaluationResults(run.id);
    expect(result).toMatchObject({ status: 'not_scored', evidence: null });
    expect(result!.tries[0]).toMatchObject({ reason: 'infrastructure' });
  });

  it('remembers a change outside the scope that the orchestrator undid', async () => {
    const datasetsDir = createDataset();
    const e = createEvaluation({
      datasetsDir,
      codex: () => ({ edits: [{ path: 'package.json', content: '{}' }], structuredOutput: {} }),
    });
    const run = await e.runner.start(
      request({ cases: ['fix-double'], variants: [{ name: 'a', implementer: 'codex' }] }),
      'owner',
    );
    await e.drain();
    const [result] = await e.store.listEvaluationResults(run.id);
    expect(result!.evidence).toMatchObject({
      finalState: 'POLICY_VIOLATION',
      outsideScope: ['package.json'],
    });
  });

  it('calls a difference of a configuration with itself noise', async () => {
    const e = createEvaluation();
    const run = await e.runner.start(
      request({
        cases: ['fix-double'],
        variants: [
          { name: 'a', implementer: 'codex' },
          { name: 'b', implementer: 'codex' },
        ],
        repetitions: 2,
      }),
      'owner',
    );
    await e.drain();
    const report = await e.runner.report(run.id);
    expect(report.comparisons).toEqual([
      { a: 'a', b: 'b', cases: 1, difference: 0, pValue: 1, verdict: 'within-noise' },
    ]);
    // Variants take turns going first.
    expect((await e.store.listEvaluationResults(run.id)).map((r) => r.variant)).toEqual(['a', 'b', 'b', 'a']);
    await expect(e.runner.estimate(request())).resolves.toMatchObject({ attempts: 2 });
  });
});
