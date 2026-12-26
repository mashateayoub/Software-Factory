import { z } from 'zod';

export const SeveritySchema = z.enum(['critical', 'high', 'medium', 'low', 'info']);
export type Severity = z.infer<typeof SeveritySchema>;

export const ReviewFindingSchema = z.object({
  id: z.string(),
  severity: SeveritySchema,
  category: z.enum([
    'correctness',
    'security',
    'maintainability',
    'architecture',
    'testing',
    'requirements',
    'performance',
  ]),
  file: z.string(),
  lineStart: z.number().int().nonnegative().nullable(),
  description: z.string(),
  evidence: z.string(),
  recommendation: z.string(),
  earlier: z
    .object({
      relation: z.enum(['repeats', 'contradicts']),
      ref: z.string().describe('The ref of the earlier finding, exactly as given'),
    })
    .nullable()
    .default(null)
    .describe(
      'repeats: the same problem as an earlier finding, still not fixed. contradicts: following this recommendation would undo what an earlier finding asked for. null: neither, or there are no earlier reviews',
    ),
});
/** `earlier` is absent on findings stored before it existed. */
export type ReviewFinding = Omit<z.infer<typeof ReviewFindingSchema>, 'earlier'> & {
  earlier?: z.infer<typeof ReviewFindingSchema>['earlier'];
  /**
   * Set by the factory, never by a reviewer: a new medium finding about code that did not change since
   * an earlier review of the same run. It is shown to the approver and does not block.
   */
  late?: true;
};

export const ReviewResultSchema = z.object({
  verdict: z.enum(['approved', 'changes_required']),
  findings: z.array(ReviewFindingSchema),
  requirementsValidated: z.array(z.string()),
  remainingRisks: z.array(z.string()),
});
export type ReviewResult = Omit<z.infer<typeof ReviewResultSchema>, 'findings'> & {
  findings: ReviewFinding[];
};

export const BLOCKING_SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium'];

export function blockingFindings(review: ReviewResult): ReviewFinding[] {
  return review.findings.filter((f) => BLOCKING_SEVERITIES.includes(f.severity) && !f.late);
}

/** Independent verification of blocking findings (a read-only 'verify' execution). */
export const FindingVerdictSchema = z.enum(['confirmed', 'refuted', 'inconclusive']);
export type FindingVerdict = z.infer<typeof FindingVerdictSchema>;

export const VerificationResultSchema = z.object({
  verdicts: z.array(
    z.object({
      findingId: z.string(),
      verdict: FindingVerdictSchema,
      evidence: z.string().describe('What was checked: code read, command run and its output'),
    }),
  ),
});
export type VerificationResult = z.infer<typeof VerificationResultSchema>;

export interface FindingVerification {
  findingId: string;
  verdict: FindingVerdict;
  evidence: string;
  provider: string;
  executionId: string | null;
}

/**
 * Blocking findings a repair must address. A finding is dropped only when the verifier refuted it
 * with evidence, and critical findings are never dropped.
 */
export function actionableFindings(
  review: ReviewResult,
  verification: readonly Pick<FindingVerification, 'findingId' | 'verdict'>[] | null | undefined,
): ReviewFinding[] {
  const refuted = new Set(
    (verification ?? []).filter((v) => v.verdict === 'refuted').map((v) => v.findingId),
  );
  return blockingFindings(review).filter((f) => f.severity === 'critical' || !refuted.has(f.id));
}

/** What is still open when a review lets a change through, for the human who decides on the merge. */
export interface ReviewOutcome {
  verdict: ReviewResult['verdict'];
  /** Findings not refuted by the verifier, most severe first. */
  open: Array<{ severity: Severity; count: number }>;
  refuted: number;
  summary: string;
}

/**
 * Describe a review in terms of what it left open. A change passes when nothing *blocks* it, which is
 * not the same as the reviewer approving it, so the summary never says "approved" over open findings
 * or a `changes_required` verdict.
 */
export function reviewOutcome(
  review: ReviewResult,
  verification: readonly Pick<FindingVerification, 'findingId' | 'verdict'>[] | null | undefined,
): ReviewOutcome {
  const actionable = new Set(actionableFindings(review, verification));
  const left = review.findings.filter(
    (f) => !BLOCKING_SEVERITIES.includes(f.severity) || f.late || actionable.has(f),
  );
  const late = left.filter((f) => f.late).length;
  const open = SeveritySchema.options
    .map((severity) => ({ severity, count: left.filter((f) => f.severity === severity).length }))
    .filter((o) => o.count > 0);
  const refuted = review.findings.length - left.length;
  const parts = [
    actionable.size ? `${actionable.size} blocking` : 'no blocking findings',
    ...(open.length ? [`${open.map((o) => `${o.count} ${o.severity}`).join(', ')} open`] : []),
    ...(late ? [`${late} raised late, on code that did not change since the last review`] : []),
    ...(refuted ? [`${refuted} refuted by verification`] : []),
    ...(review.verdict === 'changes_required' && !review.findings.length
      ? ['reviewer asked for changes without naming a finding']
      : []),
  ];
  const clean = review.verdict === 'approved' && !review.findings.length;
  return {
    verdict: review.verdict,
    open,
    refuted,
    summary: clean ? 'approved, no findings' : parts.join('; '),
  };
}
