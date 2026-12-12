import { describe, expect, it } from 'vitest';
import { reviewOutcome, type ReviewResult, type Severity } from '@factory/contracts';

const review = (verdict: ReviewResult['verdict'], ...severities: Severity[]): ReviewResult => ({
  verdict,
  findings: severities.map((severity, i) => ({
    id: `F-${i}`,
    severity,
    category: 'correctness',
    file: 'a.js',
    lineStart: 1,
    description: 'd',
    evidence: 'e',
    recommendation: 'r',
  })),
  requirementsValidated: [],
  remainingRisks: [],
});

describe('reviewOutcome', () => {
  it('says "approved" only when the reviewer approved with no findings', () => {
    expect(reviewOutcome(review('approved'), null).summary).toBe('approved, no findings');
    expect(reviewOutcome(review('approved', 'info'), null).summary).toBe('no blocking findings; 1 info open');
    expect(reviewOutcome(review('changes_required', 'low', 'low', 'info'), null)).toMatchObject({
      open: [
        { severity: 'low', count: 2 },
        { severity: 'info', count: 1 },
      ],
      summary: 'no blocking findings; 2 low, 1 info open',
    });
  });

  it('reports refuted findings separately and keeps a refuted critical one open', () => {
    const refuted = [0, 1].map((i) => ({ findingId: `F-${i}`, verdict: 'refuted' as const }));
    expect(reviewOutcome(review('changes_required', 'high', 'medium'), refuted).summary).toBe(
      'no blocking findings; 2 refuted by verification',
    );
    expect(reviewOutcome(review('changes_required', 'critical', 'medium'), refuted).summary).toBe(
      '1 blocking; 1 critical open; 1 refuted by verification',
    );
  });

  it('shows a change request that names no finding', () => {
    expect(reviewOutcome(review('changes_required'), null).summary).toBe(
      'no blocking findings; reviewer asked for changes without naming a finding',
    );
  });
});
