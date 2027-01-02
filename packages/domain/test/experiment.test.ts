import { describe, expect, it } from 'vitest';
import { SuccessRuleSchema } from '@factory/contracts';
import { decide, type ExperimentAttempt } from '../src/index.js';

const rule = SuccessRuleSchema.parse({});
const attempt = (
  caseId: string,
  candidate: boolean,
  over: Partial<ExperimentAttempt> = {},
): ExperimentAttempt => ({
  caseId,
  category: 'fix',
  candidate,
  passed: true,
  repairCycles: 0,
  executions: 3,
  costUsd: 1,
  tokens: 1000,
  regressions: 0,
  missedSecurityDefects: 0,
  ...over,
});
const cases = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`);

describe('the decision of an experiment', () => {
  it('calls a candidate better or worse only beyond noise', () => {
    const run = (base: boolean, cand: boolean, n: number) =>
      decide(
        cases(n).flatMap((c) => [attempt(c, false, { passed: base }), attempt(c, true, { passed: cand })]),
        rule,
      );
    expect(run(false, true, 8)).toMatchObject({ outcome: 'better', failedLimits: [] });
    expect(run(true, false, 8).outcome).toBe('worse');
    // Five cases cannot show anything at p < 0.05.
    expect(run(false, true, 5).outcome).toBe('inconclusive');
  });

  it('gives identical configurations no winner in at least 95% of simulated experiments', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const trials = 2000;
    let winners = 0;
    for (let t = 0; t < trials; t++) {
      const difficulty = cases(12).map(() => random());
      const attempts = cases(12).flatMap((c, i) =>
        [false, true].flatMap((candidate) =>
          [1, 2].map(() => attempt(c, candidate, { passed: random() > difficulty[i]! })),
        ),
      );
      if (decide(attempts, rule).outcome !== 'inconclusive') winners++;
    }
    expect(winners / trials).toBeLessThanOrEqual(0.05);
  });

  it('fails a candidate that improves the metric but fails a security case', () => {
    const attempts = [
      ...cases(8).flatMap((c) => [attempt(c, false, { passed: false }), attempt(c, true)]),
      attempt('auth', false, { category: 'security-review' }),
      attempt('auth', true, { category: 'security-review', passed: false }),
    ];
    const d = decide(attempts, rule);
    expect(d.outcome).toBe('better');
    expect(d.failedLimits).toEqual(['a security case failed: auth']);
  });

  it('fails a candidate that breaks more checks or costs much more', () => {
    const d = decide(
      cases(3).flatMap((c) => [attempt(c, false), attempt(c, true, { costUsd: 2, regressions: 1 })]),
      rule,
    );
    expect(d.failedLimits).toEqual([
      'more checks broke than with the baseline, on 3 case(s)',
      'cost per attempt rose by 100%, more than 25%',
    ]);
  });
});
