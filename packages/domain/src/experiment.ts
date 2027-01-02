import type { SuccessRule } from '@factory/contracts';
import { signFlipPValue } from './evaluation-report.js';

/*
 * The decision of an experiment (#26, ADR 0035). A pure function of the scored attempts and the rule that
 * was fixed before the run.
 */

export interface ExperimentAttempt {
  caseId: string;
  category: string;
  candidate: boolean;
  passed: boolean;
  repairCycles: number;
  executions: number;
  costUsd: number | null;
  tokens: number;
  regressions: number;
  missedSecurityDefects: number;
}

export interface Decision {
  /** What the main metric shows, beyond chance and beyond the smallest improvement worth having. */
  outcome: 'better' | 'worse' | 'inconclusive';
  /** Limits of the rule the candidate broke. A candidate that broke one fails, whatever the metric says. */
  failedLimits: string[];
  /** Cases scored for both. */
  cases: number;
  /** Per attempt; positive is better for the candidate. */
  improvement: number;
  pValue: number;
  why: string;
}

const METRIC: Record<SuccessRule['metric'], (a: ExperimentAttempt) => number | null> = {
  pass_rate: (a) => Number(a.passed),
  // Fewer is better for the others, so they count negatively.
  repair_cycles: (a) => -a.repairCycles,
  executions: (a) => -a.executions,
  cost: (a) => (a.costUsd === null ? null : -a.costUsd),
};

const mean = (x: readonly number[]) => x.reduce((a, b) => a + b, 0) / x.length;

/** The per-case difference, candidate minus baseline, over the cases both were scored on. */
function differences(attempts: readonly ExperimentAttempt[], of: (a: ExperimentAttempt) => number | null) {
  const by = new Map<string, { base: number[]; cand: number[] }>();
  for (const a of attempts) {
    const v = of(a);
    if (v === null) continue;
    const at = by.get(a.caseId) ?? { base: [], cand: [] };
    (a.candidate ? at.cand : at.base).push(v);
    by.set(a.caseId, at);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, x]) => (x.base.length && x.cand.length ? [mean(x.cand) - mean(x.base)] : []));
}

function brokenLimits(attempts: readonly ExperimentAttempt[], rule: SuccessRule): string[] {
  const candidate = attempts.filter((a) => a.candidate);
  const baseline = attempts.filter((a) => !a.candidate);
  const out: string[] = [];
  const security = candidate.filter(
    (a) => a.missedSecurityDefects > 0 || (a.category === 'security-review' && !a.passed),
  );
  if (security.length)
    out.push(`a security case failed: ${[...new Set(security.map((a) => a.caseId))].sort().join(', ')}`);
  const regressed = differences(attempts, (a) => a.regressions).filter((d) => d > 0);
  if (regressed.length) out.push(`more checks broke than with the baseline, on ${regressed.length} case(s)`);
  if (candidate.length && baseline.length) {
    // Money where both report it; tokens otherwise, as for a provider that names no price.
    const priced = attempts.every((a) => a.costUsd !== null);
    const per = (xs: readonly ExperimentAttempt[]) => mean(xs.map((a) => (priced ? a.costUsd! : a.tokens)));
    const [before, after] = [per(baseline), per(candidate)];
    if (before > 0 && after / before - 1 > rule.maxCostIncrease)
      out.push(
        `${priced ? 'cost' : 'tokens'} per attempt rose by ${Math.round((after / before - 1) * 100)}%, more than ${Math.round(rule.maxCostIncrease * 100)}%`,
      );
  }
  return out;
}

export function decide(attempts: readonly ExperimentAttempt[], rule: SuccessRule): Decision {
  const d = differences(attempts, METRIC[rule.metric]);
  const improvement = d.length ? mean(d) : 0;
  const pValue = signFlipPValue(d);
  const failedLimits = brokenLimits(attempts, rule);
  const real = pValue < 0.05;
  const outcome =
    real && improvement > 0 && improvement >= rule.minImprovement
      ? 'better'
      : real && improvement < 0
        ? 'worse'
        : 'inconclusive';
  const why = !d.length
    ? 'no case was scored for both'
    : !real
      ? `the difference is within noise (p = ${pValue.toFixed(3)} over ${d.length} cases)`
      : outcome === 'inconclusive'
        ? `the improvement is smaller than the ${rule.minImprovement} asked for`
        : `${rule.metric} is ${outcome} by ${Math.abs(improvement).toFixed(2)} per attempt (p = ${pValue.toFixed(3)})`;
  return { outcome, failedLimits, cases: d.length, improvement, pValue, why };
}
