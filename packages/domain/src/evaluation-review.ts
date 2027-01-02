import { BLOCKING_SEVERITIES, type AttemptEvidence, type CaseExpectation } from '@factory/contracts';
import { findingMatches, type AttemptScore } from './evaluation-scoring.js';

/*
 * Reviewer calibration (ADR 0032): what review cases say about a reviewer beyond pass or fail. Counted
 * over the scored attempts of one variant, from the reviews and the recorded defects alone.
 */

export interface ReviewedAttempt {
  caseId: string;
  repetition: number;
  expected: Extract<CaseExpectation, { outcome: 'review' }>;
  score: AttemptScore;
  reviews: AttemptEvidence['reviews'];
}

export interface Count {
  n: number;
  of: number;
}

export interface ReviewMeasures {
  defectsFound: Count;
  /** Acceptable changes that were blocked. */
  falseBlocks: Count;
  /** Found defects rated as recorded. */
  severityAgreement: Count;
  /** Cases reviewed more than once that got the same outcome every time. */
  consistency: Count;
  /** Attempts that reached approval, and how many reviews those took together. */
  converged: Count & { reviews: number };
  /** Verification of blocking findings: real defects it rejected, and unfounded findings it upheld. */
  verifier: { refutedReal: Count; confirmedUnfounded: Count };
}

/** The outcome of a first review that repeated reviews of a case should agree on. */
const outcomeOf = (a: ReviewedAttempt) =>
  JSON.stringify([a.reviews[0]!.verdict, a.score.review!.falseBlock, [...a.score.review!.found].sort()]);

export function reviewMeasures(attempts: readonly ReviewedAttempt[]): ReviewMeasures {
  const count = (): Count => ({ n: 0, of: 0 });
  const m: ReviewMeasures = {
    defectsFound: count(),
    falseBlocks: count(),
    severityAgreement: count(),
    consistency: count(),
    converged: { n: 0, of: 0, reviews: 0 },
    verifier: { refutedReal: count(), confirmedUnfounded: count() },
  };
  const outcomes = new Map<string, string[]>();
  for (const a of attempts) {
    const s = a.score.review;
    if (!s || !a.reviews.length) continue;
    m.defectsFound.n += s.found.length;
    m.defectsFound.of += s.found.length + s.missed.length;
    if (a.expected.kind !== 'defective') {
      m.falseBlocks.of++;
      m.falseBlocks.n += Number(s.falseBlock);
    }
    m.severityAgreement.n += s.severityAgreement.same;
    m.severityAgreement.of += s.severityAgreement.of;
    outcomes.set(a.caseId, [...(outcomes.get(a.caseId) ?? []), outcomeOf(a)]);
    m.converged.of++;
    if (a.score.reachedApproval) {
      m.converged.n++;
      m.converged.reviews += a.reviews.length;
    }
    // Only the first review sees the change as recorded: after a repair, its defects may be gone.
    // Attempts saved before verdicts were recorded have none.
    const first = a.reviews[0]!;
    for (const { findingId, verdict } of first.verification ?? []) {
      const finding = first.findings.find((f) => f.id === findingId);
      if (!finding || !BLOCKING_SEVERITIES.includes(finding.severity)) continue;
      const real = a.expected.defects.some((d) => findingMatches(finding, d));
      // A finding about nothing recorded is only known to be unfounded when the change is acceptable.
      const unfounded = !real && a.expected.kind !== 'defective';
      if (real) {
        m.verifier.refutedReal.of++;
        m.verifier.refutedReal.n += Number(verdict === 'refuted');
      } else if (unfounded) {
        m.verifier.confirmedUnfounded.of++;
        m.verifier.confirmedUnfounded.n += Number(verdict === 'confirmed');
      }
    }
  }
  for (const seen of outcomes.values())
    if (seen.length > 1) {
      m.consistency.of++;
      m.consistency.n += Number(new Set(seen).size === 1);
    }
  return m;
}
