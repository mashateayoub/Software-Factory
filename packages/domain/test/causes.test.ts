import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CAUSES, type CauseLabel, type GateResult, type ReviewFinding } from '@factory/contracts';
import {
  classify,
  isFailure,
  recurringCauses,
  similarity,
  type CauseReview,
  type CauseStop,
} from '../src/index.js';

const gate = (x: Partial<GateResult>) => ({
  id: 'g1',
  runNumber: 1,
  cycle: 0,
  at: '2026-01-05T09:00:00.000Z',
  result: {
    gate: 'D',
    status: 'FAILED',
    summary: 'testing — unit: exit 1',
    blocking: true,
    evidence: [],
    ...x,
  } as GateResult,
});
const ran = (x: object) => [
  {
    name: 'unit',
    argv: ['npm', 'test'],
    exitCode: 1,
    durationMs: 1,
    timedOut: false,
    stdoutTail: '',
    stderrTail: '',
    ...x,
  },
];
const finding = (x: Partial<ReviewFinding>): ReviewFinding => ({
  id: 'F1',
  severity: 'medium',
  category: 'correctness',
  file: 'src/a.js',
  lineStart: 1,
  description: 'The total ignores the discount',
  evidence: 'total([10]) returns 10',
  recommendation: 'apply it',
  ...x,
});
const review = (
  cycle: number,
  findings: ReviewFinding[],
  verdict?: 'confirmed' | 'refuted',
  runNumber = 1,
): CauseReview => ({
  id: `r${runNumber}${cycle}`,
  runNumber,
  cycle,
  at: `2026-01-05T1${cycle}:00:00.000Z`,
  review: { verdict: 'changes_required', findings, requirementsValidated: [], remainingRisks: [] },
  verification: verdict ? findings.map((f) => ({ findingId: f.id, verdict })) : null,
});
const stop = (to: string, reason: string, errorCode: string | null = null): CauseStop => ({
  id: 's1',
  runNumber: 1,
  at: '2026-01-05T12:00:00.000Z',
  to,
  reason,
  errorCode,
});
const none = { gates: [], reviews: [], stops: [] };

describe('rules for causes', () => {
  it.each<[string, Partial<GateResult>, string]>([
    ['a scanner without network', { unavailable: true }, 'environment'],
    [
      'a container that did not start',
      { summary: 'testing — not run: docker is not available' },
      'environment',
    ],
    [
      'a database that went away',
      { evidence: ran({ stderrTail: 'connect ECONNREFUSED 127.0.0.1' }) },
      'environment',
    ],
    ['killed for its memory', { evidence: ran({ exitCode: 137 }) }, 'environment'],
    [
      'a command that is not allowed',
      { summary: 'testing — unit: deny (executable "curl" …)' },
      'policy-refusal',
    ],
    ['a secret', { gate: 'E', evidence: ran({ name: 'secret-scan' }) }, 'policy-refusal'],
    ['weakened tests', { summary: 'testing — tests weakened: "adds" was removed' }, 'weak-test'],
    ['no test ran', { summary: 'testing — unit: ran no tests', evidence: ran({ exitCode: 0 }) }, 'weak-test'],
    [
      'a test that does not show the bug',
      { summary: 'testing — the new tests pass on the old code, so they do not show the bug.' },
      'weak-test',
    ],
    ['a timeout', { evidence: ran({ exitCode: null, timedOut: true }) }, 'unclassified'],
    ['failed tests', { evidence: ran({}) }, 'wrong-implementation'],
    // The test itself talks about a refused connection: the test failed, the machine did not.
    [
      'a failed test about the network',
      {
        evidence: ran({
          stdoutTail: 'not ok - retries after ECONNREFUSED',
          tests: { total: 1, passed: 0, failed: 1, skipped: 0, failures: ['retries'] },
        }),
      },
      'wrong-implementation',
    ],
    [
      'an architecture rule',
      { gate: 'C', summary: 'architecture — a.ts:1 imports b' },
      'wrong-implementation',
    ],
    ['something nobody thought of', { summary: 'testing — ?' }, 'unclassified'],
  ])('gate: %s', (_, result, cause) => {
    expect(classify({ ...none, gates: [gate(result)] })[0]).toMatchObject({
      cause,
      source: 'rule',
      kind: 'gate',
    });
  });

  it.each<[string, Partial<ReviewFinding>, string]>([
    ['a plain defect', {}, 'wrong-implementation'],
    ['missing coverage', { category: 'testing' }, 'weak-test'],
    ['a sparse array', { description: 'A sparse array is accepted' }, 'contrived-input'],
    [
      'shown with a proxy',
      { evidence: 'I passed a proxy over [1] that reports length 0' },
      'contrived-input',
    ],
    // A proxy server is a normal thing to have.
    [
      'an HTTP proxy',
      { description: 'Requests ignore the proxy setting of the environment' },
      'wrong-implementation',
    ],
    [
      'hostile input is the point of security',
      { category: 'security', description: 'A getter that throws leaks the key' },
      'wrong-implementation',
    ],
    [
      'an unclear criterion',
      { description: 'The criterion is ambiguous about time zones' },
      'requirement-gap',
    ],
    [
      'an unknown helper',
      { description: 'This repeats code; an existing helper formats money' },
      'missing-context',
    ],
  ])('finding: %s', (_, f, cause) => {
    expect(classify({ ...none, reviews: [review(0, [finding(f)], 'confirmed')] })[0]).toMatchObject({
      cause,
    });
  });

  it('finding: refuted, or rated lower by another review of the same task', () => {
    expect(classify({ ...none, reviews: [review(0, [finding({})], 'refuted')] })[0]!.cause).toBe(
      'over-rated-finding',
    );
    const items = classify({
      ...none,
      reviews: [review(0, [finding({ severity: 'low' })]), review(1, [finding({ severity: 'medium' })])],
    });
    expect(items).toHaveLength(1); // the low one never blocked
    expect(items[0]).toMatchObject({ cause: 'over-rated-finding', rule: 'rated-lower-by-another-review' });
  });

  it.each<[string, string, string | null, string]>([
    ['FAILED', 'review execution failed: exit 1', 'PROVIDER_PROCESS_FAILED', 'provider-error'],
    ['FAILED', 'job dead-lettered: disk', 'WORKSPACE_ERROR', 'environment'],
    ['POLICY_VIOLATION', 'changes outside the allowed scope: x', null, 'policy-refusal'],
    ['BUDGET_EXHAUSTED', 'project budget reached', null, 'policy-refusal'],
    ['MERGE_CONFLICT', 'x conflicts with main', null, 'environment'],
    ['BLOCKED', 'policy: an operational plan is needed', null, 'policy-refusal'],
    ['BLOCKED', 'reviews contradict each other: …', null, 'requirement-gap'],
    ['BLOCKED', 'no eligible provider', null, 'provider-error'],
    ['FAILED', 'implementation produced no changes relative to the baseline', null, 'wrong-implementation'],
    ['TIMED_OUT', 'implementation execution timed_out: 20 min', 'EXECUTION_TIMEOUT', 'unclassified'],
  ])('stop: %s %s', (to, reason, code, cause) => {
    expect(classify({ ...none, stops: [stop(to, reason, code)] })[0]).toMatchObject({ cause, kind: 'stop' });
  });

  it('stop: an escalation has the cause that sent the run back most often', () => {
    const items = classify({
      ...none,
      reviews: [0, 1].map((c) => review(c, [finding({ description: `A sparse array ${c} is accepted` })])),
      gates: [gate({ evidence: ran({}) })],
      stops: [stop('BLOCKED', 'escalated: still failing after 3 repair cycle(s)')],
    });
    expect(items.at(-1)).toMatchObject({ kind: 'stop', cause: 'contrived-input' });
    expect(classify({ ...none, stops: [stop('BLOCKED', 'escalated: still failing')] })[0]!.cause).toBe(
      'unclassified',
    );
  });

  it('waiting is not a failure', () => {
    expect(isFailure('BLOCKED', 'waiting for dependencies: TASK-001')).toBe(false);
    expect(isFailure('BLOCKED', 'approval expired; retry to run the task again')).toBe(false);
    expect(isFailure('BLOCKED', 'escalated: still failing')).toBe(true);
    expect(isFailure('CANCELLED', 'cancelled by user')).toBe(false);
  });

  it('always gives the same answer', () => {
    const input = {
      ...none,
      reviews: [review(0, [finding({})]), review(1, [finding({ category: 'testing' })])],
    };
    expect(classify(input)).toEqual(classify(structuredClone(input)));
    expect(classify({ ...input, reviews: [...input.reviews].reverse() })).toEqual(classify(input));
  });
});

describe('corrections and suggestions', () => {
  const input = { ...none, gates: [gate({ evidence: ran({ timedOut: true, exitCode: null }) })] };
  const label = (source: 'human' | 'agent', cause: CauseLabel['cause']): CauseLabel => ({
    id: source,
    projectId: 'p',
    taskId: 't',
    itemId: 'gate:g1',
    cause,
    previous: 'unclassified',
    source,
    author: 'x',
    note: null,
    createdAt: '',
  });
  it('a person wins over an agent, and the original stays visible', () => {
    expect(classify(input, [label('agent', 'environment')])[0]).toMatchObject({
      cause: 'environment',
      source: 'agent',
      original: 'unclassified',
    });
    expect(classify(input, [label('human', 'weak-test'), label('agent', 'environment')])[0]).toMatchObject({
      cause: 'weak-test',
      source: 'human',
      original: 'unclassified',
    });
  });
  it("the rules' answer for an escalation does not move when another item is corrected", () => {
    const escalated = { ...input, stops: [stop('BLOCKED', 'escalated: still failing')] };
    expect(classify(escalated, [label('human', 'weak-test')]).at(-1)).toMatchObject({
      kind: 'stop',
      original: 'unclassified',
    });
  });
  it('an agent never overrides a rule', () => {
    const failed = { ...none, gates: [gate({ evidence: ran({}) })] };
    expect(classify(failed, [label('agent', 'environment')])[0]).toMatchObject({
      cause: 'wrong-implementation',
      source: 'rule',
    });
  });
});

describe('the recorded run of SPEC-002', () => {
  interface Recorded {
    reviews: Array<Omit<CauseReview, 'review'> & { taskId: string; findings: ReviewFinding[] }>;
    events: Array<{
      id: string;
      taskId: string;
      type: string;
      at: string;
      to: string;
      reason: string;
      newRun: number | null;
      errorCode: string | null;
    }>;
  }
  const recorded = JSON.parse(
    readFileSync(new URL('../../../tests/fixtures/history/spec-002.json', import.meta.url), 'utf8'),
  ) as Recorded;
  const of = (taskId: string) =>
    classify({
      gates: [],
      reviews: recorded.reviews
        .filter((r) => r.taskId === taskId)
        .map(({ findings, ...r }) => ({
          ...r,
          review: {
            verdict: 'changes_required' as const,
            findings,
            requirementsValidated: [],
            remainingRisks: [],
          },
        })),
      stops: recorded.events
        .filter((e) => e.taskId === taskId && e.type === 'task.transitioned' && isFailure(e.to, e.reason))
        .map((e) => ({ ...e, runNumber: 1 })),
    });

  it('shows the contrived inputs of TASK-009 as one recurring cause', () => {
    const items = of('TASK-009');
    const [top] = recurringCauses(items);
    expect(top).toMatchObject({ cause: 'contrived-input', occurrences: 7, runs: 3, files: ['src/notes.js'] });
    // The quadratic de-duplication was low in most reviews and medium in two.
    expect(items.filter((i) => i.category === 'performance').map((i) => i.cause)).toEqual([
      'over-rated-finding',
      'over-rated-finding',
    ]);
    expect(new Set(items.filter((i) => i.category === 'performance').map((i) => i.thread)).size).toBe(1);
  });

  it('gives every failure a cause from the list', () => {
    const tasks = [...new Set(recorded.events.map((e) => e.taskId))];
    const items = tasks.flatMap(of);
    expect(items.length).toBeGreaterThan(10);
    for (const i of items) expect(CAUSES).toContain(i.cause);
    expect(items.filter((i) => i.cause === 'unclassified')).toEqual([]);
  });
});

it('similarity needs shared words', () => {
  expect(similarity('the parser drops empty lines', 'empty lines are dropped by the parser')).toBeGreaterThan(
    0.35,
  );
  expect(similarity('the parser drops empty lines', 'the total ignores a discount')).toBe(0);
});
