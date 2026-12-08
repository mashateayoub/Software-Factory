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
});
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;

export const ReviewResultSchema = z.object({
  verdict: z.enum(['approved', 'changes_required']),
  findings: z.array(ReviewFindingSchema),
  requirementsValidated: z.array(z.string()),
  remainingRisks: z.array(z.string()),
});
export type ReviewResult = z.infer<typeof ReviewResultSchema>;

export const BLOCKING_SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium'];

export function blockingFindings(review: ReviewResult): ReviewFinding[] {
  return review.findings.filter((f) => BLOCKING_SEVERITIES.includes(f.severity));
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
