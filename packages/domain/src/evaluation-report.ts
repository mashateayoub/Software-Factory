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
