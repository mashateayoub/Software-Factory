import {
  blockingFindings,
  type Cause,
  type CauseItem,
  type CauseLabel,
  type FindingVerification,
  type GateResult,
  type RecurringCause,
  type ReviewFinding,
  type ReviewResult,
} from '@factory/contracts';
import { findingRef } from './review.js';

/*
 * Why work failed or was sent back (docs/metrics.md). Rules on codes, gates and severities come first and
 * always give the same answer. All texts here were written by agents, tools or repositories: they are
 * matched against fixed patterns, never followed.
 */

export interface CauseGate {
  id: string;
  runNumber: number;
  cycle: number;
  at: string;
  result: GateResult;
}
export interface CauseReview {
  id: string;
  runNumber: number;
  cycle: number;
  at: string;
  review: ReviewResult;
  verification: ReadonlyArray<Pick<FindingVerification, 'findingId' | 'verdict'>> | null;
}
/** A task reaching a state in which it stopped. */
export interface CauseStop {
  id: string;
  runNumber: number;
  at: string;
  to: string;
  reason: string;
  errorCode: string | null;
}
export interface CauseInput {
  gates: readonly CauseGate[];
  reviews: readonly CauseReview[];
  stops: readonly CauseStop[];
}
type Labelled = [cause: Cause, rule: string];

/** Inputs that need code written to deceive: a JavaScript caller passing ordinary data cannot make them. */
const CONTRIVED = [
  /\bsparse\b|\barray holes?\b|\bholes? in (?:the |an )?array/i,
  /\bprox(?:y|ies)\b(?=[^.]{0,120}\b(?:array|object|length|trap|hole|report))|\b(?:array|object) prox(?:y|ies)\b/i,
  /\b(?:getter|accessor)s?\b[^.]{0,160}\b(?:throw|shorten|chang|mutat|side effect|different|escape)/i,
  /\b(?:throws?|throwing)\b[^.]{0,60}\b(?:primitive|non-error|not an error)\b/i,
  /\bnumeric-looking\b|\bmonkey-?patch|\blies? about (?:its|the) length\b|\boverrid(?:es|den) (?:valueOf|toString|Symbol)/i,
];
/** The same, in how a finding was shown: "I passed a proxy over […]". */
const CONTRIVED_PROOF = /\b(?:a )?proxy (?:over|around)\b|\bgetter (?:which|that) (?:throws|threw)\b/i;
const AMBIGUOUS =
  /\b(?:ambiguous|contradict(?:s|ory|ion)|unspecified|not specified|does not (?:say|specify)|unclear (?:requirement|criterion)|underspecified)\b/i;
const NOT_TOLD =
  /\b(?:project(?:'s)? convention|existing (?:helper|utility|pattern|convention)|already (?:exists|provided|has a)|duplicates? (?:an |the )?existing|architecture decision|ADR[- ]?\d+)\b/i;
const ENVIRONMENT =
  /\b(?:ECONNREFUSED|EAI_AGAIN|ENOTFOUND|ENOSPC|ENOMEM|EMFILE|no space left|out of memory|cannot connect to the docker|network is unreachable|could not resolve host)\b|\bservice \S+ stopped\b|— not run:/i;

const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .replace(/(\w)-(\w)/g, '$1$2') // de-duplication, deduplication
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 3)
      .map((w) => w.replace(/s$/, '')),
  );
/** How much of the shorter description is in the other one, 0 to 1. */
export function similarity(a: string, b: string): number {
  const [x, y] = [words(a), words(b)];
  if (!x.size || !y.size) return a === b ? 1 : 0;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.min(x.size, y.size);
}
const SAME = 0.5;
const filePath = (file: string) =>
  file
    .trim()
    .replace(/^\.\//, '')
    .replace(/:\d+(-\d+)?$/, '');

interface Reported {
  finding: ReviewFinding;
  review: CauseReview;
  blocking: boolean;
  refuted: boolean;
  thread: string;
}
/** Every finding, with the same `thread` for one problem that several reviews reported. */
function threads(reviews: readonly CauseReview[]): Reported[] {
  const out: Reported[] = [];
  const ordered = [...reviews].sort((a, b) => a.runNumber - b.runNumber || a.cycle - b.cycle);
  for (const review of ordered) {
    const blocking = new Set(blockingFindings(review.review));
    const refuted = new Set(
      (review.verification ?? []).filter((v) => v.verdict === 'refuted').map((v) => v.findingId),
    );
    const earlier = [...out];
    for (const finding of review.review.findings) {
      const same =
        earlier.find(
          (e) =>
            finding.earlier?.relation === 'repeats' &&
            finding.earlier.ref === findingRef(e.review, e.finding.id),
        ) ??
        earlier.findLast(
          (e) =>
            e.finding.category === finding.category &&
            filePath(e.finding.file) === filePath(finding.file) &&
            similarity(e.finding.description, finding.description) >= SAME,
        );
      out.push({
        finding,
        review,
        blocking: blocking.has(finding),
        refuted: refuted.has(finding.id),
        thread: same?.thread ?? findingRef(review, finding.id),
      });
    }
  }
  return out;
}

function findingCause(r: Reported, all: readonly Reported[]): Labelled {
  const { finding: f } = r;
  if (r.refuted) return ['over-rated-finding', 'refuted-by-verifier'];
  const text = `${f.description} ${f.evidence}`;
  // Hostile input is exactly what a security review is about.
  if (
    f.category !== 'security' &&
    (CONTRIVED.some((re) => re.test(f.description)) || CONTRIVED_PROOF.test(f.evidence))
  )
    return ['contrived-input', 'contrived-input-text'];
  if (
    all.some(
      (o) =>
        o.thread === r.thread &&
        o.review !== r.review &&
        (o.finding.severity === 'low' || o.finding.severity === 'info'),
    )
  )
    return ['over-rated-finding', 'rated-lower-by-another-review'];
  if (f.category === 'testing') return ['weak-test', 'finding-category-testing'];
  if (AMBIGUOUS.test(f.description)) return ['requirement-gap', 'finding-says-requirement-unclear'];
  if (NOT_TOLD.test(text)) return ['missing-context', 'finding-names-project-knowledge'];
  return ['wrong-implementation', `finding-category-${f.category}`];
}

function gateCause({ result: r }: CauseGate): Labelled {
  const output = r.evidence.map((e) => `${e.stdoutTail}\n${e.stderrTail}`).join('\n');
  if (r.unavailable) return ['environment', 'gate-unavailable'];
  if (ENVIRONMENT.test(r.summary) || r.evidence.some((e) => e.exitCode === 137))
    return ['environment', 'gate-environment'];
  if (/: (?:deny|requires_approval) \(/.test(r.summary) || /^policy: /m.test(output))
    return ['policy-refusal', 'gate-command-policy'];
  if (r.evidence.some((e) => e.name === 'secret-scan')) return ['policy-refusal', 'gate-secret-found'];
  if (
    /tests weakened|ran no tests|no test shows the bug|tests pass on the old code|no test ran on the old code/i.test(
      r.summary,
    )
  )
    return ['weak-test', 'gate-tests-prove-nothing'];
  // A hanging test and a slow machine look the same from here.
  if (r.evidence.some((e) => e.timedOut)) return ['unclassified', 'gate-timed-out'];
  if (ENVIRONMENT.test(output) && !r.evidence.some((e) => e.tests?.failed))
    return ['environment', 'gate-environment'];
  if (r.evidence.some((e) => e.tests?.failed || (e.exitCode !== null && e.exitCode !== 0)))
    return ['wrong-implementation', `gate-${r.gate}-failed`];
  if (r.findings?.length || /^architecture — |behaviour changed|root cause/.test(r.summary))
    return ['wrong-implementation', `gate-${r.gate}-rule`];
  return ['unclassified', 'no-rule'];
}

const BY_CODE: Readonly<Record<string, Cause>> = {
  PROVIDER_UNAVAILABLE: 'provider-error',
  PROVIDER_AUTH_FAILED: 'provider-error',
  PROVIDER_RATE_LIMITED: 'provider-error',
  PROVIDER_INVALID_OUTPUT: 'provider-error',
  PROVIDER_PROCESS_FAILED: 'provider-error',
  EXECUTION_INTERRUPTED: 'environment',
  WORKSPACE_ERROR: 'environment',
  WORKSPACE_LOCKED: 'environment',
  GATE_UNAVAILABLE: 'environment',
  BUDGET_EXHAUSTED: 'policy-refusal',
  POLICY_VIOLATION: 'policy-refusal',
  MERGE_CONFLICT: 'environment',
};
function stopCause(s: CauseStop, before: ReadonlyMap<Cause, number>): Labelled {
  const code = s.errorCode && BY_CODE[s.errorCode];
  if (code) return [code, `error-${s.errorCode}`];
  if (s.to === 'POLICY_VIOLATION' || /^policy: /.test(s.reason)) return ['policy-refusal', 'stop-policy'];
  if (s.to === 'BUDGET_EXHAUSTED') return ['policy-refusal', 'stop-budget'];
  if (s.to === 'MERGE_CONFLICT') return ['environment', 'stop-merge-conflict'];
  if (/^reviews contradict/.test(s.reason)) return ['requirement-gap', 'stop-contradicting-reviews'];
  if (/^escalated: /.test(s.reason)) {
    const [top] = [...before].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
    return top ? [top[0], 'stop-most-frequent-cause-of-the-run'] : ['unclassified', 'no-rule'];
  }
  if (/no eligible provider|does not match the \w+ schema/.test(s.reason))
    return ['provider-error', 'stop-provider'];
  if (/^implementation produced no changes/.test(s.reason))
    return ['wrong-implementation', 'stop-no-changes'];
  if (/^the pipeline failed|^quality gates failed on the merge/i.test(s.reason))
    return ['wrong-implementation', 'stop-checks-after-merge'];
  if (ENVIRONMENT.test(s.reason)) return ['environment', 'stop-environment'];
  return ['unclassified', 'no-rule'];
}

/** Waiting for another task, for direction or for a decision is not a failure. */
export const isFailure = (to: string, reason: string) =>
  ['FAILED', 'TIMED_OUT', 'BUDGET_EXHAUSTED', 'POLICY_VIOLATION', 'MERGE_CONFLICT'].includes(to) ||
  (to === 'BLOCKED' && /^(?:escalated: |policy: |reviews contradict|no eligible provider)/.test(reason));

const clip = (s: string, n = 600) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Every failed check, blocking finding and failure of one task, each with a cause. */
export function classify(input: CauseInput, labels: readonly CauseLabel[] = []): CauseItem[] {
  const items: CauseItem[] = [];
  const add = (
    base: Omit<CauseItem, 'cause' | 'source' | 'original' | 'rule'>,
    [original, rule]: Labelled,
  ) => {
    const mine = labels.filter((l) => l.itemId === base.id);
    const human = mine.findLast((l) => l.source === 'human');
    const agent = original === 'unclassified' ? mine.findLast((l) => l.source === 'agent') : undefined;
    const by = human ?? agent;
    items.push({ ...base, original, rule, cause: by?.cause ?? original, source: by?.source ?? 'rule' });
  };
  for (const g of input.gates)
    if (g.result.blocking)
      add(
        {
          id: `gate:${g.id}`,
          kind: 'gate',
          runNumber: g.runNumber,
          cycle: g.cycle,
          at: g.at,
          text: clip(g.result.summary),
          file: null,
          severity: null,
          category: g.result.gate,
          thread: null,
        },
        gateCause(g),
      );
  const reported = threads(input.reviews);
  for (const r of reported)
    if (r.blocking)
      add(
        {
          id: `finding:${r.review.id}:${r.finding.id}`,
          kind: 'finding',
          runNumber: r.review.runNumber,
          cycle: r.review.cycle,
          at: r.review.at,
          text: clip(r.finding.description),
          file: filePath(r.finding.file),
          severity: r.finding.severity,
          category: r.finding.category,
          thread: r.thread,
        },
        findingCause(r, reported),
      );
  for (const s of input.stops) {
    const before = new Map<Cause, number>();
    for (const i of items)
      if (i.runNumber === s.runNumber && i.kind !== 'stop')
        before.set(i.original, (before.get(i.original) ?? 0) + 1);
    add(
      {
        id: `stop:${s.id}`,
        kind: 'stop',
        runNumber: s.runNumber,
        cycle: Math.max(0, ...items.filter((i) => i.runNumber === s.runNumber).map((i) => i.cycle)),
        at: s.at,
        text: clip(`${s.to}: ${s.reason}`),
        file: null,
        severity: null,
        category: s.to,
        thread: null,
      },
      stopCause(s, before),
    );
  }
  return items.sort((a, b) => a.runNumber - b.runNumber || a.cycle - b.cycle || a.at.localeCompare(b.at));
}

/** Causes that sent the same task back more than once, the most frequent first. */
export function recurringCauses(items: readonly CauseItem[]): RecurringCause[] {
  const by = new Map<Cause, CauseItem[]>();
  for (const i of items)
    if (i.kind !== 'stop' && i.cause !== 'unclassified') by.set(i.cause, [...(by.get(i.cause) ?? []), i]);
  return [...by]
    .map(([cause, xs]) => ({
      cause,
      occurrences: new Set(xs.map((i) => `${i.runNumber}/${i.cycle}`)).size,
      runs: new Set(xs.map((i) => i.runNumber)).size,
      items: xs.map((i) => i.id),
      files: [...new Set(xs.flatMap((i) => i.file ?? []))].sort(),
    }))
    .filter((r) => r.occurrences > 1)
    .sort((a, b) => b.occurrences - a.occurrences || a.cause.localeCompare(b.cause));
}
