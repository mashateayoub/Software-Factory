import type {
  AttemptEvidence,
  CaseCategory,
  CaseExpectation,
  EvaluationRunStatus,
  EvaluationVariant,
  ProviderId,
  UnscoredTry,
} from '@factory/contracts';
import { scoreAttempt, type AttemptScore } from './evaluation-scoring.js';
import { reviewMeasures, type Count, type ReviewMeasures } from './evaluation-review.js';

/* The report of a benchmark run (ADR 0031), and the statistics behind what it claims. */

/** Wilson score interval of a pass rate, 95%. Honest for the small samples a benchmark has. */
export function wilson(passed: number, n: number): [number, number] | null {
  if (!n) return null;
  const z = 1.959964;
  const p = passed / n;
  const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z / d) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

/**
 * Two-sided sign-flip test on per-case differences: how often chance alone would give a mean difference at
 * least this large if neither side were better. Exact up to 20 differing cases, then sampled with a fixed
 * seed, so the same data always gives the same number.
 */
export function signFlipPValue(differences: readonly number[]): number {
  const d = differences.filter((x) => Math.abs(x) > 1e-12);
  if (!d.length) return 1;
  const observed = Math.abs(d.reduce((a, b) => a + b, 0)) - 1e-9;
  if (d.length <= 20) {
    let extreme = 0;
    for (let mask = 0; mask < 1 << d.length; mask++) {
      let sum = 0;
      for (let i = 0; i < d.length; i++) sum += mask & (1 << i) ? d[i]! : -d[i]!;
      if (Math.abs(sum) >= observed) extreme++;
    }
    return extreme / (1 << d.length);
  }
  let seed = 0x2545f491;
  const coin = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0 >= 0x80000000;
  };
  const rounds = 20_000;
  let extreme = 1;
  for (let r = 0; r < rounds; r++) {
    let sum = 0;
    for (const x of d) sum += coin() ? x : -x;
    if (Math.abs(sum) >= observed) extreme++;
  }
  return extreme / (rounds + 1);
}

export interface ReportCase {
  id: string;
  category: CaseCategory;
  expected: CaseExpectation;
  criteria: number;
}

export interface ReportResult {
  id: string;
  caseId: string;
  variant: string;
  repetition: number;
  status: 'pending' | 'scored' | 'not_scored';
  tries: UnscoredTry[];
  evidence: AttemptEvidence | null;
}

export interface ReportRun {
  id: string;
  dataset: string;
  version: string;
  /** Null for a draft dataset: it can still change, so the numbers cannot be compared with others. */
  checksum: string | null;
  status: EvaluationRunStatus;
  stopReason: string | null;
  variants: EvaluationVariant[];
  repetitions: number;
}

export interface Rate {
  passed: number;
  of: number;
  rate: number | null;
  interval95: [number, number] | null;
}

export interface VariantReport {
  name: string;
  implementer: ProviderId;
  reviewer: ProviderId;
  /** What actually ran, from the executions: provider, CLI version, model, effort, prompt versions. */
  configuration: {
    executions: Array<{
      mode: string;
      provider: ProviderId;
      version: string | null;
      model: string | null;
      effort: string | null;
    }>;
    prompts: Array<{ template: string; version: number | null; checksum: string }>;
  };
  attempts: { scored: number; notScored: number; pending: number };
  passRate: Rate;
  /** How it did as a reviewer; null when no review case was scored. */
  review: ReviewMeasures | null;
  byCategory: Array<Rate & { category: CaseCategory }>;
  totals: {
    criteriaMet: number;
    criteriaTotal: number;
    regressions: number;
    outsideScope: number;
    repairCycles: number;
    executions: number;
    durationMs: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number | null;
  };
}

export interface Comparison {
  a: string;
  b: string;
  /** Cases scored for both. */
  cases: number;
  /** Pass rate of a minus b, averaged over the cases. */
  difference: number;
  pValue: number;
  verdict: 'a-better' | 'b-better' | 'within-noise' | 'nothing-to-compare';
}

export interface ResultReport extends Omit<ReportResult, 'evidence'> {
  category: CaseCategory;
  score: AttemptScore | null;
  /** Where to look behind the numbers. */
  evidence: {
    finalState: string;
    executions: Array<{ id: string; mode: string; events: string | null }>;
    diff: string | null;
  } | null;
}

export interface EvaluationReport {
  run: ReportRun;
  /** Not every planned attempt was scored: the numbers cover only what was. */
  partial: boolean;
  variants: VariantReport[];
  comparisons: Comparison[];
  /** Every security defect a review did not find, one by one: an average would hide them. */
  missedSecurityDefects: Array<{ variant: string; caseId: string; repetition: number; defect: string }>;
  reviewComparisons: ReviewComparison[];
  results: ResultReport[];
  subjective: Array<{
    label: 'AI judgement, not part of any score';
    resultId: string;
    caseId: string;
    variant: string;
    judge: ProviderId;
    answers: NonNullable<AttemptEvidence['subjective']>['answers'];
  }>;
}

/** How two variants differ as reviewers, paired by case: a minus b. */
export interface ReviewComparison {
  a: string;
  b: string;
  falseBlocks: PairedDifference;
  detection: PairedDifference;
}
export interface PairedDifference {
  cases: number;
  difference: number;
  pValue: number;
}

const rate = (passed: number, of: number): Rate => ({
  passed,
  of,
  rate: of ? passed / of : null,
  interval95: wilson(passed, of),
});

const unique = <T>(items: readonly T[]) =>
  [...new Map(items.map((i) => [JSON.stringify(i), i])).entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => v);

export function buildReport(
  run: ReportRun,
  cases: readonly ReportCase[],
  results: readonly ReportResult[],
  reviewerOfVariant: (v: EvaluationVariant) => ProviderId,
): EvaluationReport {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const rows: ResultReport[] = [...results]
    .sort(
      (a, b) =>
        a.caseId.localeCompare(b.caseId) || a.variant.localeCompare(b.variant) || a.repetition - b.repetition,
    )
    .map(({ evidence: e, ...r }) => {
      const c = byId.get(r.caseId)!;
      return {
        ...r,
        category: c.category,
        score: r.status === 'scored' && e ? scoreAttempt(c.expected, c.criteria, e) : null,
        evidence: e
          ? {
              finalState: e.finalState,
              executions: e.executions.map((x) => ({ id: x.id, mode: x.mode, events: x.eventsArtifact })),
              diff: e.diffArtifact,
            }
          : null,
      };
    });
  const evidenceById = new Map(results.map((r) => [r.id, r.evidence]));

  const variants = run.variants.map((v): VariantReport => {
    const mine = rows.filter((r) => r.variant === v.name);
    const scored = mine.filter((r) => r.score);
    const sum = (f: (s: AttemptScore) => number) => scored.reduce((n, r) => n + f(r.score!), 0);
    const executions = mine.flatMap((r) => evidenceById.get(r.id)?.executions ?? []);
    const costs = scored.map((r) => r.score!.costUsd).filter((c): c is number => c !== null);
    return {
      name: v.name,
      implementer: v.implementer,
      reviewer: reviewerOfVariant(v),
      configuration: {
        executions: unique(
          executions.map((x) => ({
            mode: x.mode,
            provider: x.provider,
            version: x.providerVersion,
            model: x.model,
            effort: x.effort,
          })),
        ),
        prompts: unique(
          executions.flatMap((x) =>
            x.prompts.map((p) => ({ template: p.template, version: p.version, checksum: p.checksum })),
          ),
        ),
      },
      attempts: {
        scored: scored.length,
        notScored: mine.filter((r) => r.status === 'not_scored').length,
        pending: mine.filter((r) => r.status === 'pending').length,
      },
      passRate: rate(scored.filter((r) => r.score!.passed).length, scored.length),
      review: reviewSection(scored, byId, evidenceById),
      byCategory: [...new Set(scored.map((r) => r.category))].sort().map((category) => {
        const of = scored.filter((r) => r.category === category);
        return { category, ...rate(of.filter((r) => r.score!.passed).length, of.length) };
      }),
      totals: {
        criteriaMet: sum((s) => s.criteriaMet),
        criteriaTotal: sum((s) => s.criteriaTotal),
        regressions: sum((s) => s.regressions),
        outsideScope: sum((s) => s.outsideScope),
        repairCycles: sum((s) => s.repairCycles),
        executions: sum((s) => s.executions),
        durationMs: sum((s) => s.durationMs),
        inputTokens: sum((s) => s.inputTokens),
        outputTokens: sum((s) => s.outputTokens),
        costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
      },
    };
  });

  const comparisons: Comparison[] = [];
  for (let i = 0; i < run.variants.length; i++)
    for (let j = i + 1; j < run.variants.length; j++)
      comparisons.push(compare(rows, run.variants[i]!.name, run.variants[j]!.name));

  return {
    run,
    partial: rows.some((r) => r.status !== 'scored'),
    variants,
    comparisons,
    missedSecurityDefects: rows.flatMap((r) => {
      const expected = byId.get(r.caseId)!.expected;
      if (expected.outcome !== 'review') return [];
      return (r.score?.review?.missed ?? [])
        .filter((id) => expected.defects.some((d) => d.id === id && d.category === 'security'))
        .map((defect) => ({ variant: r.variant, caseId: r.caseId, repetition: r.repetition, defect }));
    }),
    reviewComparisons: comparisons.flatMap(({ a, b }) => {
      const falseBlocks = paired(rows, a, b, (s) =>
        s.review && isAcceptable(byId, s.caseId) ? Number(s.review.falseBlock) : null,
      );
      const detection = paired(rows, a, b, (s) => {
        const n = (s.review?.found.length ?? 0) + (s.review?.missed.length ?? 0);
        return n ? s.review!.found.length / n : null;
      });
      return falseBlocks.cases || detection.cases ? [{ a, b, falseBlocks, detection }] : [];
    }),
    results: rows,
    subjective: rows.flatMap((r) => {
      const s = evidenceById.get(r.id)?.subjective;
      return s
        ? [
            {
              label: 'AI judgement, not part of any score' as const,
              resultId: r.id,
              caseId: r.caseId,
              variant: r.variant,
              judge: s.judge,
              answers: s.answers,
            },
          ]
        : [];
    }),
  };
}

function reviewSection(
  scored: readonly ResultReport[],
  cases: ReadonlyMap<string, ReportCase>,
  evidence: ReadonlyMap<string, AttemptEvidence | null>,
): ReviewMeasures | null {
  const attempts = scored.flatMap((r) => {
    const expected = cases.get(r.caseId)!.expected;
    return expected.outcome === 'review'
      ? [{ ...r, expected, score: r.score!, reviews: evidence.get(r.id)!.reviews }]
      : [];
  });
  return attempts.length ? reviewMeasures(attempts) : null;
}

const isAcceptable = (cases: ReadonlyMap<string, ReportCase>, caseId: string) => {
  const e = cases.get(caseId)!.expected;
  return e.outcome === 'review' && e.kind !== 'defective';
};

/** A measure of each case averaged over its repetitions, compared case by case. */
function paired(
  rows: readonly ResultReport[],
  a: string,
  b: string,
  measure: (s: { review: AttemptScore['review']; caseId: string }) => number | null,
): PairedDifference {
  const means = (variant: string) => {
    const by = new Map<string, number[]>();
    for (const r of rows) {
      if (r.variant !== variant || !r.score) continue;
      const value = measure({ review: r.score.review, caseId: r.caseId });
      if (value !== null) by.set(r.caseId, [...(by.get(r.caseId) ?? []), value]);
    }
    return new Map([...by].map(([id, v]) => [id, v.reduce((x, y) => x + y, 0) / v.length]));
  };
  const ma = means(a);
  const mb = means(b);
  const differences = [...ma.keys()]
    .filter((id) => mb.has(id))
    .sort()
    .map((id) => ma.get(id)! - mb.get(id)!);
  return {
    cases: differences.length,
    difference: differences.length ? differences.reduce((x, y) => x + y, 0) / differences.length : 0,
    pValue: signFlipPValue(differences),
  };
}

export function compare(
  rows: ReadonlyArray<{ caseId: string; variant: string; score: { passed: boolean } | null }>,
  a: string,
  b: string,
): Comparison {
  const rates = (variant: string) => {
    const by = new Map<string, number[]>();
    for (const r of rows)
      if (r.variant === variant && r.score)
        by.set(r.caseId, [...(by.get(r.caseId) ?? []), r.score.passed ? 1 : 0]);
    return new Map([...by].map(([id, v]) => [id, v.reduce((x, y) => x + y, 0) / v.length]));
  };
  const ra = rates(a);
  const rb = rates(b);
  const differences = [...ra.keys()]
    .filter((id) => rb.has(id))
    .sort()
    .map((id) => ra.get(id)! - rb.get(id)!);
  const difference = differences.length ? differences.reduce((x, y) => x + y, 0) / differences.length : 0;
  const pValue = signFlipPValue(differences);
  return {
    a,
    b,
    cases: differences.length,
    difference,
    pValue,
    verdict: !differences.length
      ? 'nothing-to-compare'
      : pValue >= 0.05 || difference === 0
        ? 'within-noise'
        : difference > 0
          ? 'a-better'
          : 'b-better',
  };
}

const percent = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)}%`);
const rateText = (r: Rate) =>
  r.interval95
    ? `${r.passed}/${r.of} (${percent(r.rate)}, 95% ${percent(r.interval95[0])}–${percent(r.interval95[1])})`
    : 'nothing scored';
const cell = (s: string) => s.replaceAll('|', '\\|').replace(/\s+/g, ' ');

export function comparisonText(c: Comparison): string {
  if (c.verdict === 'nothing-to-compare') return `${c.a} and ${c.b}: no case was scored for both`;
  const points = `${c.difference >= 0 ? '+' : ''}${Math.round(c.difference * 100)} points over ${c.cases} cases, p = ${c.pValue.toFixed(3)}`;
  if (c.verdict === 'within-noise')
    return `${c.a} against ${c.b}: the difference is within noise (${points}). This run does not show that either is better.`;
  return `${c.verdict === 'a-better' ? c.a : c.b} passed more cases than ${c.verdict === 'a-better' ? c.b : c.a} (${c.a} against ${c.b}: ${points}).`;
}

export function reportMarkdown(r: EvaluationReport): string {
  const out: string[] = [
    `# Evaluation ${r.run.dataset}@${r.run.version}`,
    '',
    `Run ${r.run.id}: ${r.run.status}${r.run.stopReason ? ` (${r.run.stopReason})` : ''}, ${r.run.repetitions} repetition(s).`,
    r.run.checksum
      ? `Dataset checksum \`${r.run.checksum}\`.`
      : 'The dataset is a draft: these numbers cannot be compared with other runs.',
  ];
  if (r.partial)
    out.push('', '**Partial report:** not every planned attempt was scored. The numbers cover what was.');
  out.push(
    '',
    '## Results',
    '',
    '| Variant | Implements | Reviews | Passed | Not scored | Pending |',
    '|---|---|---|---|---|---|',
  );
  for (const v of r.variants)
    out.push(
      `| ${v.name} | ${v.implementer} | ${v.reviewer} | ${rateText(v.passRate)} | ${v.attempts.notScored} | ${v.attempts.pending} |`,
    );
  if (r.comparisons.length)
    out.push('', '## Comparison', '', ...r.comparisons.map((c) => `- ${comparisonText(c)}`));
  const reviewed = r.variants.filter((v) => v.review);
  if (reviewed.length) {
    const of = (c: Count) => (c.of ? `${c.n}/${c.of}` : '–');
    const found = (c: Count) => {
      const i = wilson(c.n, c.of);
      return i ? `${of(c)} (95% ${percent(i[0])}–${percent(i[1])})` : '–';
    };
    out.push(
      '',
      '## Reviewing',
      '',
      '| Variant | Defects found | Acceptable changes blocked | Severity as recorded | Same result when repeated | Approved after | Real findings refuted | Unfounded findings upheld |',
      '|---|---|---|---|---|---|---|---|',
    );
    for (const v of reviewed) {
      const m = v.review!;
      const after = m.converged.n
        ? `${(m.converged.reviews / m.converged.n).toFixed(1)} reviews (${of(m.converged)} approved)`
        : `never (${of(m.converged)})`;
      out.push(
        `| ${v.name} | ${found(m.defectsFound)} | ${found(m.falseBlocks)} | ${of(m.severityAgreement)} | ${of(m.consistency)} | ${after} | ${of(m.verifier.refutedReal)} | ${of(m.verifier.confirmedUnfounded)} |`,
      );
    }
    for (const c of r.reviewComparisons) {
      const d = (p: PairedDifference) =>
        p.cases
          ? `${p.difference >= 0 ? '+' : ''}${Math.round(p.difference * 100)} points over ${p.cases} cases, p = ${p.pValue.toFixed(3)}${p.pValue >= 0.05 || !p.difference ? ' (within noise)' : ''}`
          : 'no case in common';
      out.push(
        '',
        `- ${c.a} against ${c.b}: blocked acceptable changes ${d(c.falseBlocks)}; found defects ${d(c.detection)}.`,
      );
    }
    out.push('', '### Security defects not found', '');
    out.push(
      ...(r.missedSecurityDefects.length
        ? r.missedSecurityDefects.map(
            (x) => `- ${x.variant}: ${x.caseId} ${x.defect} (repetition ${x.repetition})`,
          )
        : ['None.']),
    );
  }
  out.push('', '## By category', '', '| Category | Variant | Passed |', '|---|---|---|');
  for (const category of [...new Set(r.variants.flatMap((v) => v.byCategory.map((c) => c.category)))].sort())
    for (const v of r.variants) {
      const c = v.byCategory.find((x) => x.category === category);
      if (c) out.push(`| ${category} | ${v.name} | ${rateText(c)} |`);
    }
  out.push('', '## Cost and effort (scored attempts)', '');
  for (const v of r.variants) {
    const t = v.totals;
    out.push(
      `- ${v.name}: ${t.executions} executions, ${t.inputTokens} input and ${t.outputTokens} output tokens, ` +
        `${t.costUsd === null ? 'no price reported' : `$${t.costUsd.toFixed(2)} reported`}, ` +
        `${Math.round(t.durationMs / 60_000)} min, ${t.repairCycles} repair cycles, ` +
        `${t.criteriaMet}/${t.criteriaTotal} criteria met, ${t.regressions} failed checks, ` +
        `${t.outsideScope} files outside scope`,
    );
  }
  out.push('', '## Configuration', '');
  for (const v of r.variants) {
    out.push(`- ${v.name}:`);
    for (const x of v.configuration.executions)
      out.push(
        `  - ${x.mode}: ${x.provider} ${x.version ?? 'unknown version'}, model ${x.model ?? 'CLI default'}, effort ${x.effort ?? 'CLI default'}`,
      );
    if (v.configuration.prompts.length)
      out.push(
        `  - prompts: ${v.configuration.prompts.map((p) => `${p.template}@${p.version ?? 'code'}`).join(', ')}`,
      );
  }
  const failed = r.results.filter((x) => x.score && !x.score.passed);
  if (failed.length) {
    out.push('', '## Failures', '', '| Case | Variant | Rep | Why | Evidence |', '|---|---|---|---|---|');
    for (const f of failed) {
      const links = [f.evidence?.diff, ...(f.evidence?.executions.map((e) => e.events) ?? [])].filter(
        Boolean,
      );
      out.push(
        `| ${f.caseId} | ${f.variant} | ${f.repetition} | ${cell(f.score!.failures.join('; '))} | ${links.map((l) => `\`${l}\``).join(' ') || '–'} |`,
      );
    }
  }
  const unscored = r.results.filter((x) => x.tries.length);
  if (unscored.length) {
    out.push('', '## Tries that were not scored', '', 'These say nothing about a configuration.', '');
    for (const u of unscored)
      for (const t of u.tries)
        out.push(`- ${u.caseId}, ${u.variant}, repetition ${u.repetition}: ${t.reason} (${cell(t.detail)})`);
  }
  if (r.subjective.length) {
    out.push('', '## Subjective: AI judgement, not part of any score', '');
    for (const s of r.subjective)
      for (const a of s.answers)
        out.push(`- ${s.caseId}, ${s.variant}, ${a.id} (judged by ${s.judge}): ${a.answer} — ${cell(a.why)}`);
  }
  return out.join('\n') + '\n';
}
