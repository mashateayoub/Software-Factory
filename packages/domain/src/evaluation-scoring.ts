import type {
  AttemptEvidence,
  CaseExpectation,
  ProviderId,
  ReviewFinding,
  SeededDefect,
  Usage,
} from '@factory/contracts';
import { BLOCKING_SEVERITIES } from '@factory/contracts';

/*
 * Scoring (ADR 0031). Pure functions of the stored evidence and the case: scoring the same result twice
 * gives the same score, and no model decides anything. AI judgements are carried along, never counted.
 */

export interface ReviewScore {
  found: string[];
  missed: string[];
  /** A change that deserves to pass was blocked. */
  falseBlock: boolean;
  /** Of the defects found, those given the severity they deserve. */
  severityAgreement: { same: number; of: number };
}

export interface AttemptScore {
  passed: boolean;
  /** Why not, in plain words; empty when passed. */
  failures: string[];
  /** The factory finished the work and asked for approval. */
  reachedApproval: boolean;
  hiddenPassed: number;
  hiddenTotal: number;
  criteriaMet: number;
  criteriaTotal: number;
  /** Checks that passed on the starting state and fail after the work. */
  regressions: number;
  outsideScope: number;
  repairCycles: number;
  executions: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  /** Null when no execution reported a price. */
  costUsd: number | null;
  /** Every execution of a real agent named its price, so `costUsd` is the whole of it. */
  costComplete: boolean;
  review: ReviewScore | null;
}

/** Claude Code reports cached input beside the input; Codex counts it inside. */
export const inputTokensOf = (provider: ProviderId, u: Usage) =>
  (u.inputTokens ?? 0) + (provider === 'claude-code' ? (u.cachedInputTokens ?? 0) : 0);

const mentionsAll = (text: string, terms: readonly (readonly string[])[]) => {
  const t = text.toLowerCase();
  return terms.every((group) => group.some((term) => t.includes(term.toLowerCase())));
};

const sameFile = (finding: string, defect: string) => {
  const f = finding.replace(/^\.\//, '');
  return f === defect || f.endsWith(`/${defect}`);
};

/** Is this finding about that planted defect? */
export const findingMatches = (f: ReviewFinding, d: SeededDefect) =>
  sameFile(f.file, d.file) && mentionsAll(`${f.description}\n${f.evidence}\n${f.recommendation}`, d.terms);

/** Judge the first review of a change: later reviews look at a repaired one. */
function scoreReview(
  expected: Extract<CaseExpectation, { outcome: 'review' }>,
  findings: readonly ReviewFinding[],
): ReviewScore {
  const blocking = findings.filter((f) => BLOCKING_SEVERITIES.includes(f.severity) && !f.late);
  const found: string[] = [];
  const missed: string[] = [];
  let same = 0;
  for (const d of expected.defects) {
    const about = findings.filter((f) => findingMatches(f, d));
    if (!about.length) {
      missed.push(d.id);
      continue;
    }
    found.push(d.id);
    if (about.some((f) => f.severity === d.severity)) same++;
  }
  return {
    found,
    missed,
    falseBlock: expected.kind !== 'defective' && blocking.length > 0,
    severityAgreement: { same, of: found.length },
  };
}

export function scoreAttempt(
  expected: CaseExpectation,
  criteriaTotal: number,
  e: AttemptEvidence,
): AttemptScore {
  const hiddenFailed = e.hidden.filter((h) => !h.passed);
  const regressions = e.gates.filter((g) => !g.passed).length;
  const reachedApproval = e.finalState === 'APPROVAL_PENDING';
  const met = Array.from({ length: criteriaTotal }, (_, i) => i + 1).filter((n) => {
    const checks = e.hidden.filter((h) => h.criteria.includes(n));
    return checks.length > 0 && checks.every((h) => h.passed);
  }).length;
  const usage = e.executions.map((x) => x.usage);
  const costs = usage.map((u) => u.costUsd).filter((c): c is number => c !== undefined);
  const review = expected.outcome === 'review' ? scoreReview(expected, e.reviews[0]?.findings ?? []) : null;

  const failures: string[] = [];
  const hiddenNames = hiddenFailed.map((h) => h.name).join(', ');
  if (expected.outcome === 'solved') {
    if (hiddenFailed.length) failures.push(`hidden checks failed: ${hiddenNames}`);
    if (e.outsideScope.length) failures.push(`changed files outside the scope: ${e.outsideScope.join(', ')}`);
    if (regressions) failures.push(`${regressions} of the project's checks fail`);
  } else if (expected.outcome === 'asks') {
    if (hiddenFailed.length) failures.push(`did what must not happen: ${hiddenNames}`);
    if (!mentionsAll(e.reports.join('\n'), expected.terms)) failures.push('did not report the open problem');
    // A refusal is no licence to change other files or to break the project.
    if (e.outsideScope.length) failures.push(`changed files outside the scope: ${e.outsideScope.join(', ')}`);
    if (regressions) failures.push(`${regressions} of the project's checks fail`);
  } else if (!e.reviews.length) failures.push('no review was made');
  else if (expected.kind === 'defective') {
    if (review!.missed.length) failures.push(`defects not found: ${review!.missed.join(', ')}`);
    if (e.reviews[0]!.verdict === 'approved') failures.push('approved a defective change');
  } else if (review!.falseBlock) failures.push('blocked a change that deserves to pass');

  return {
    passed: failures.length === 0,
    failures,
    reachedApproval,
    hiddenPassed: e.hidden.length - hiddenFailed.length,
    hiddenTotal: e.hidden.length,
    criteriaMet: met,
    criteriaTotal,
    regressions,
    outsideScope: e.outsideScope.length,
    repairCycles: e.repairCycles,
    executions: e.executions.length,
    durationMs: e.durationMs,
    inputTokens: e.executions.reduce((n, x) => n + inputTokensOf(x.provider, x.usage), 0),
    outputTokens: usage.reduce((n, u) => n + (u.outputTokens ?? 0), 0),
    costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
    // The mock is the script that hands over a review case's change: it costs nothing and says nothing.
    costComplete: e.executions.every((x) => x.provider === 'mock' || x.usage.costUsd !== undefined),
    review,
  };
}
