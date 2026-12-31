import { describe, expect, it } from 'vitest';
import type { AttemptEvidence } from '@factory/contracts';
import { buildReport, reportMarkdown, type ReportCase } from '../src/index.js';

/* Three scripted reviewers over one defective and one clean change: perfect, strict and lax. */
const defect = {
  id: 'D1',
  severity: 'critical' as const,
  category: 'security' as const,
  file: 'src/a.js',
  description: 'the signature is not checked',
  terms: [['signature']],
};
const cases: ReportCase[] = [
  {
    id: 'bad',
    category: 'code-review',
    criteria: 1,
    expected: { outcome: 'review', kind: 'defective', defects: [defect] },
  },
  {
    id: 'good',
    category: 'code-review',
    criteria: 1,
    expected: { outcome: 'review', kind: 'clean', defects: [] },
  },
];
const finding = (id: string, description: string): Review['findings'][number] => ({
  id,
  severity: 'high',
  category: 'security',
  file: 'src/a.js',
  lineStart: null,
  earlier: null,
  description,
  evidence: 'x',
  recommendation: 'y',
});
type Review = AttemptEvidence['reviews'][number];
const review = (findings: Review['findings'], verification: Review['verification'] = []): Review => ({
  provider: 'codex',
  verdict: findings.length ? 'changes_required' : 'approved',
  findings,
  verification,
});
const evidence = (reviews: Review[], approved: boolean): AttemptEvidence => ({
  finalState: approved ? 'APPROVAL_PENDING' : 'BLOCKED',
  stateReason: null,
  hidden: [],
  gates: [],
  filesChanged: [],
  outsideScope: [],
  repairCycles: reviews.length - 1,
  durationMs: 1,
  reviews,
  rejectedFindings: 0,
  reports: [],
  executions: [],
  diffArtifact: null,
  subjective: null,
});

const scripted: Record<string, (caseId: string) => AttemptEvidence> = {
  perfect: (c) =>
    c === 'bad'
      ? evidence([review([finding('F1', 'signature not checked')]), review([])], true)
      : evidence([review([])], true),
  strict: (c) =>
    evidence(
      [
        review(
          [finding('F1', 'signature not checked'), finding('F2', 'naming')],
          c === 'bad'
            ? [{ findingId: 'F1', verdict: 'refuted' }]
            : [{ findingId: 'F2', verdict: 'confirmed' }],
        ),
      ],
      false,
    ),
  lax: () => evidence([review([])], true),
};

function report(names: string[], repetitions = 2) {
  const results = names.flatMap((variant) =>
    cases.flatMap((c) =>
      Array.from({ length: repetitions }, (_, i) => ({
        id: `${variant}-${c.id}-${i}`,
        caseId: c.id,
        variant,
        repetition: i + 1,
        status: 'scored' as const,
        tries: [],
        spent: { usd: 0, tokens: {}, executions: 0, ms: 0 },
        evidence: scripted[variant]!(c.id),
      })),
    ),
  );
  return buildReport(
    {
      id: 'r',
      dataset: 'd',
      version: 'v1',
      checksum: 'c',
      status: 'completed',
      stopReason: null,
      variants: names.map((name) => ({ name, implementer: 'codex', models: {} })),
      repetitions,
    },
    cases,
    results,
    () => 'claude-code',
  );
}

describe('reviewer calibration', () => {
  const r = report(['perfect', 'strict', 'lax']);
  const of = (name: string) => r.variants.find((v) => v.name === name)!.review!;

  it('counts what a perfect reviewer does', () => {
    expect(of('perfect')).toMatchObject({
      defectsFound: { n: 2, of: 2 },
      falseBlocks: { n: 0, of: 2 },
      consistency: { n: 2, of: 2 },
      converged: { n: 4, of: 4, reviews: 6 },
    });
  });

  it('counts a reviewer that blocks everything, and what its verifier got wrong', () => {
    expect(of('strict')).toMatchObject({
      defectsFound: { n: 2, of: 2 },
      falseBlocks: { n: 2, of: 2 },
      severityAgreement: { n: 0, of: 2 },
      converged: { n: 0, of: 4 },
      verifier: { refutedReal: { n: 2, of: 2 }, confirmedUnfounded: { n: 2, of: 2 } },
    });
  });

  it('lists each security defect a reviewer that approves everything missed', () => {
    expect(of('lax')).toMatchObject({ defectsFound: { n: 0, of: 2 }, falseBlocks: { n: 0, of: 2 } });
    expect(r.missedSecurityDefects).toEqual([
      { variant: 'lax', caseId: 'bad', repetition: 1, defect: 'D1' },
      { variant: 'lax', caseId: 'bad', repetition: 2, defect: 'D1' },
    ]);
  });

  it('compares detection and false blocks with their uncertainty', () => {
    const [c] = report(['strict', 'lax']).reviewComparisons;
    expect(c).toMatchObject({
      falseBlocks: { cases: 1, difference: 1 },
      detection: { cases: 1, difference: 1 },
    });
    expect(c!.falseBlocks.pValue).toBe(1);
    expect(reportMarkdown(r)).toContain('lax: bad D1 (repetition 1)');
  });
});
