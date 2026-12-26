import { describe, expect, it } from 'vitest';
import type { ReviewFinding, ReviewResult } from '@factory/contracts';
import { changedLines, contradictions, markLateFindings, type EarlierFinding } from '@factory/domain';

const finding = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({
  id: 'F-1',
  severity: 'medium',
  category: 'correctness',
  file: 'src/a.ts',
  lineStart: 50,
  description: 'something new',
  evidence: 'e',
  recommendation: 'r',
  ...over,
});
const review = (...findings: ReviewFinding[]): ReviewResult => ({
  verdict: 'changes_required',
  findings,
  requirementsValidated: [],
  remainingRisks: [],
});
const old = (over: Partial<ReviewFinding> = {}, blocked = true): EarlierFinding => ({
  ref: '1.0/F-1',
  blocked,
  finding: finding({ description: 'the old problem', lineStart: 5, ...over }),
});
const changed = changedLines(
  [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -10,2 +10,3 @@ function x() {',
    '--- a comment that looks like a header',
    '-b',
    '+++ b/src/fake.ts',
    '+d',
    '+e',
    '@@ -30 +31,0 @@',
    '-gone',
    'diff --git a/old.ts b/old.ts',
    '--- a/old.ts',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-x',
    'diff --git a/run b.sh b/run b.sh',
    'old mode 100755',
    'new mode 100644',
    'diff --git a/logo.png b/logo.png',
    'index 1..2 100644',
    'Binary files a/logo.png and b/logo.png differ',
  ].join('\n'),
);
const late = (f: ReviewFinding, earlier: EarlierFinding[] = [old()]) =>
  markLateFindings(review(f), earlier, changed).findings[0]!.late === true;

describe('changedLines', () => {
  it('reads the new line numbers and is not fooled by content that looks like a header', () => {
    expect([...changed]).toEqual([
      [
        'src/a.ts',
        [
          [10, 12],
          [31, 31],
        ],
      ],
      ['old.ts', [[0, Infinity]]],
      ['run b.sh', [[0, Infinity]]],
      ['logo.png', [[0, Infinity]]],
    ]);
  });
});

describe('markLateFindings', () => {
  it('a new medium finding on code no repair touched does not block', () => {
    expect(late(finding())).toBe(true);
    expect(late(finding({ file: './src/other.ts:7', lineStart: null }))).toBe(true);
  });

  it('critical and high findings always block', () => {
    expect(late(finding({ severity: 'high' }))).toBe(false);
    expect(late(finding({ severity: 'critical' }))).toBe(false);
  });

  it('a finding on or next to a changed line blocks, as does one about a changed file', () => {
    for (const lineStart of [8, 11, 15, 33, null]) expect(late(finding({ lineStart }))).toBe(false);
  });

  it('a problem that was not fixed keeps blocking, also when the reviewer does not say it is the same', () => {
    expect(late(finding({ earlier: { relation: 'repeats', ref: '1.0/F-1' } }))).toBe(false);
    expect(
      late(finding({ lineStart: null, file: 'b.ts', description: 'same' }), [
        old({ file: 'b.ts', description: 'same' }),
      ]),
    ).toBe(false);
    expect(late(finding({ lineStart: 1 }), [old()])).toBe(false);
  });

  it('repeating something that never blocked does not make it block', () => {
    expect(late(finding({ earlier: { relation: 'repeats', ref: '1.0/F-1' } }), [old({}, false)])).toBe(true);
  });

  it('without an earlier review of this run every finding counts', () => {
    expect(markLateFindings(review(finding()), [], null).findings[0]!.late).toBeUndefined();
  });
});

describe('contradictions', () => {
  const opposite = finding({ earlier: { relation: 'contradicts', ref: '1.0/F-1' } });
  it('pairs both findings, and such a finding is never late', () => {
    expect(late(opposite)).toBe(false);
    expect(contradictions([opposite, finding()], [old()])).toEqual([{ finding: opposite, earlier: old() }]);
  });
  it('ignores an unknown reference and an earlier finding that never blocked', () => {
    expect(contradictions([opposite], [])).toEqual([]);
    expect(contradictions([opposite], [old({}, false)])).toEqual([]);
  });
});
