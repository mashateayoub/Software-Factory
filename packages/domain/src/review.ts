import type { ReviewFinding, ReviewResult } from '@factory/contracts';

/** A finding of an earlier review of the same run. */
export interface EarlierFinding {
  ref: string;
  blocked: boolean;
  finding: ReviewFinding;
}

/** The lines a change touches, per file, as they are numbered after it. */
export type ChangedLines = ReadonlyMap<string, ReadonlyArray<readonly [from: number, to: number]>>;

/** How a finding of an earlier review is named to the next reviewer. */
export const findingRef = (r: { runNumber: number; cycle: number }, findingId: string) =>
  `${r.runNumber}.${r.cycle}/${findingId}`;

/** Lines next to a change belong to it: reviewers are rarely exact, and a deletion has no lines left. */
const MARGIN = 3;
/** An unfixed problem moves a little when the code around it is repaired. */
const SAME_PLACE = 10;

const path = (file: string) =>
  file
    .trim()
    .replace(/^\.\//, '')
    .replace(/:\d+(-\d+)?$/, '');

/** Read a `git diff --unified=0 --no-renames` patch. */
export function changedLines(patch: string): ChangedLines {
  const files = new Map<string, Array<readonly [number, number]>>();
  let current: Array<readonly [number, number]> | undefined;
  let left = 0; // content lines of the hunk still to come: they may look like headers
  for (const line of patch.split('\n')) {
    if (left > 0 && /^[+-]/.test(line)) {
      left--;
      continue;
    }
    // Without lines to number (deleted, binary, only the mode) every finding about it is about the change.
    const named = /^diff --git "?a\/(.*?)"? "?b\/\1"?$/.exec(line);
    if (named) files.set(named[1]!, [[0, Infinity]]);
    const file = /^\+\+\+ (?:"?b\/(.*?)"?|\/dev\/null)\t?$/.exec(line);
    if (file) {
      current = [];
      if (file[1]) files.set(file[1], current);
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    const added = Number(hunk[3] ?? 1);
    left = Number(hunk[1] ?? 1) + added;
    const from = Number(hunk[2]);
    current?.push([from, from + Math.max(0, added - 1)]);
  }
  return files;
}

function onChangedLine(f: ReviewFinding, changed: ChangedLines): boolean {
  const ranges = changed.get(path(f.file));
  if (!ranges) return false;
  const line = f.lineStart;
  if (!line) return true; // about the file as a whole, and the file changed
  return ranges.some(([from, to]) => line >= from - MARGIN && line <= to + MARGIN);
}

/** The same problem, whether or not the reviewer said so: it must never lose its force by an omission. */
function repeats(f: ReviewFinding, e: EarlierFinding): boolean {
  if (f.earlier?.ref === e.ref && f.earlier.relation === 'repeats') return true;
  if (path(f.file) !== path(e.finding.file)) return false;
  if (f.description === e.finding.description) return true;
  return (
    f.category === e.finding.category &&
    !!f.lineStart &&
    !!e.finding.lineStart &&
    Math.abs(f.lineStart - e.finding.lineStart) <= SAME_PLACE
  );
}

const contradicted = (f: ReviewFinding, earlier: readonly EarlierFinding[]) =>
  f.earlier?.relation === 'contradicts'
    ? earlier.find((e) => e.blocked && e.ref === f.earlier!.ref)
    : undefined;

/**
 * Mark the medium findings that come too late to block: new ones about code no repair touched since the
 * last review. Without this every review of a large change finds one more thing and the task never ends.
 * Critical and high findings, unfixed ones and contradictions keep their force. `changed` is null when
 * there is nothing to compare with: then every finding counts.
 */
export function markLateFindings(
  review: ReviewResult,
  earlier: readonly EarlierFinding[],
  changed: ChangedLines | null,
): ReviewResult {
  if (!changed) return review;
  const blocked = earlier.filter((e) => e.blocked);
  return {
    ...review,
    findings: review.findings.map((f) =>
      f.severity === 'medium' &&
      !onChangedLine(f, changed) &&
      !blocked.some((e) => repeats(f, e)) &&
      !contradicted(f, earlier)
        ? { ...f, late: true as const }
        : f,
    ),
  };
}

export interface Contradiction {
  finding: ReviewFinding;
  earlier: EarlierFinding;
}

/** Blocking findings that ask for the opposite of what an earlier review of this run had repaired. */
export function contradictions(
  blocking: readonly ReviewFinding[],
  earlier: readonly EarlierFinding[],
): Contradiction[] {
  return blocking.flatMap((finding) => {
    const e = contradicted(finding, earlier);
    return e ? [{ finding, earlier: e }] : [];
  });
}
