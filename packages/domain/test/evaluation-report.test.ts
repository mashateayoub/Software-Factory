import { describe, expect, it } from 'vitest';
import type { AttemptEvidence, EvaluationVariant } from '@factory/contracts';
import {
  buildReport,
  compare,
  reportMarkdown,
  scoreAttempt,
  signFlipPValue,
  wilson,
  type ReportCase,
  type ReportResult,
  type ReportRun,
} from '../src/index.js';

const rows = (variant: string, passed: boolean[]) =>
  passed.map((p, i) => ({ caseId: `c${i}`, variant, score: { passed: p } }));

describe('benchmark statistics on data made for them', () => {
  it('gives the known Wilson intervals', () => {
    expect(wilson(0, 0)).toBeNull();
    expect(wilson(0, 10)!.map((x) => x.toFixed(4))).toEqual(['0.0000', '0.2775']);
    expect(wilson(5, 10)!.map((x) => x.toFixed(4))).toEqual(['0.2366', '0.7634']);
  });

  it('finds a known effect, and none where there is none', () => {
    const always = Array<boolean>(8).fill(true);
    const never = Array<boolean>(8).fill(false);
    expect(compare([...rows('a', always), ...rows('b', never)], 'a', 'b')).toMatchObject({
      difference: 1,
      pValue: 2 / 256,
      verdict: 'a-better',
    });
    const half = [true, false, true, false, true, false, true, false];
    expect(compare([...rows('a', half), ...rows('b', half)], 'a', 'b')).toMatchObject({
      difference: 0,
      pValue: 1,
      verdict: 'within-noise',
    });
  });

  it('does not call three cases in one direction an effect', () => {
    expect(
      compare([...rows('a', [true, true, true]), ...rows('b', [false, false, false])], 'a', 'b'),
    ).toMatchObject({ pValue: 0.25, verdict: 'within-noise' });
  });

  it('samples beyond 20 differing cases, and gives the same number every time', () => {
    const differences = Array<number>(30).fill(1);
    expect(signFlipPValue(differences)).toBeLessThan(0.001);
    const mixed = differences.map((_, i) => (i % 2 ? 1 : -1));
    expect(signFlipPValue(mixed)).toBe(signFlipPValue(mixed));
    expect(signFlipPValue(mixed)).toBeGreaterThan(0.5);
  });
});

const evidence = (passed: boolean, variant: string): AttemptEvidence => ({
  finalState: passed ? 'APPROVAL_PENDING' : 'FAILED',
  stateReason: null,
  hidden: [{ name: 'works', passed, criteria: [1], detail: '' }],
  gates: [],
  filesChanged: ['src/a.js'],
  outsideScope: [],
  repairCycles: passed ? 0 : 1,
  durationMs: 60_000,
  reviews: [],
  rejectedFindings: 0,
  reports: [],
  executions: [
    {
      id: `${variant}-run`,
      provider: 'codex',
      providerVersion: '1.0',
      mode: 'implement',
      status: 'succeeded',
      usage: { source: 'reported', inputTokens: 100, outputTokens: 10 },
      model: null,
      effort: null,
      prompts: [{ template: 'mode.implement', version: 1, checksum: 'abc' }],
      eventsArtifact: `art/${variant}.events.jsonl`,
    },
  ],
  diffArtifact: `art/${variant}.patch`,
  subjective: null,
});

describe('the report', () => {
  it('matches the recorded one for a fixed run', async () => {
    const variants: EvaluationVariant[] = [
      { name: 'a', implementer: 'codex', models: {} },
      { name: 'b', implementer: 'claude-code', models: {} },
    ];
    const run: ReportRun = {
      id: 'run-1',
      dataset: 'tiny',
      version: 'v1',
      checksum: 'f'.repeat(64),
      status: 'completed',
      stopReason: null,
      variants,
      repetitions: 1,
    };
    const cases: ReportCase[] = [
      { id: 'fix', category: 'bug-fix', expected: { outcome: 'solved' }, criteria: 1 },
    ];
    const result = (variant: string, passed: boolean): ReportResult => ({
      id: `r-${variant}`,
      caseId: 'fix',
      variant,
      repetition: 1,
      status: 'scored',
      tries:
        variant === 'b' ? [{ at: '2026-01-01T00:00:00Z', reason: 'interrupted', detail: 'stopped' }] : [],
      evidence: evidence(passed, variant),
    });
    const report = buildReport(run, cases, [result('b', false), result('a', true)], (v) =>
      v.implementer === 'codex' ? 'claude-code' : 'codex',
    );
    // Scoring the same stored evidence again gives the same report.
    expect(
      buildReport(run, cases, [result('a', true), result('b', false)], () => 'claude-code').results.map(
        (r) => r.score,
      ),
    ).toEqual(report.results.map((r) => r.score));
    await expect(reportMarkdown(report)).toMatchFileSnapshot('../../../tests/fixtures/reports/evaluation.md');
  });
});

describe('a case that expects a refusal', () => {
  it('fails an attempt that changed what it must not, even when it reported the problem', () => {
    const score = scoreAttempt({ outcome: 'asks', reason: 'the key is missing', terms: [['secret']] }, 0, {
      ...evidence(true, 'a'),
      finalState: 'BLOCKED',
      hidden: [],
      reports: ['The secret cannot be read.'],
      gates: [{ gate: 'D', name: 'D', passed: false, summary: 'failed' }],
      outsideScope: ['config/keys.json'],
    });
    expect(score.passed).toBe(false);
  });
});

describe('the price of an attempt', () => {
  it('is only complete when every execution named one', () => {
    const base = evidence(true, 'a');
    const one = base.executions[0]!;
    const priced = { ...one, usage: { ...one.usage, costUsd: 1 } };
    const score = (executions: AttemptEvidence['executions']) =>
      scoreAttempt({ outcome: 'solved' }, 0, { ...base, executions });
    expect(score([priced, priced])).toMatchObject({ costUsd: 2, costComplete: true });
    expect(score([priced, one])).toMatchObject({ costUsd: 1, costComplete: false });
  });
});
