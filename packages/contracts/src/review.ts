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
