// What the benchmarks page does with `/evaluations` (docs/evaluation.md).

export interface Dataset {
  name: string;
  version: string;
  cases: number;
  splits: Partial<Record<'dev' | 'held-out', number>>;
  problem: string | null;
}
export interface Range {
  low: number;
  expected: number;
  high: number;
}
export interface Estimate {
  attempts: number;
  executions: Range;
  /** Null for a provider with no past execution to estimate from. */
  tokens: Record<string, Range | null>;
  usd: Range | null;
  minutes: Range | null;
  notes: string[];
}
export interface Run {
  id: string;
  dataset: string;
  version: string;
  status: string;
  stopReason: string | null;
  createdAt: string;
}
export interface RunDetail {
  run: Run;
  progress: { scored: number; notScored: number; pending: number };
  used: { usd: number; tokens: Record<string, number>; executions: number; ms: number };
}

export interface VariantForm {
  implementer: string;
  /** Empty: the factory's choice. */
  reviewer: string;
  model: string;
}
export interface RunForm {
  /** `name@version` */
  dataset: string;
  split: '' | 'dev' | 'held-out';
  repetitions: string;
  variants: VariantForm[];
  usd: string;
  tokens: Record<string, string>;
  executions: string;
  minutes: string;
}

export const LIVE = ['queued', 'running', 'paused'];
export const newVariant = (implementer: string): VariantForm => ({ implementer, reviewer: '', model: '' });
export const emptyForm = (): RunForm => ({
  dataset: '',
  split: '',
  repetitions: '1',
  variants: [newVariant('codex')],
  usd: '',
  tokens: {},
  executions: '',
  minutes: '',
});

/** As the server chooses it: the other of Codex and Claude Code; the mock reviews its own work. */
export const reviewerOf = (v: VariantForm) =>
  v.reviewer ||
  (v.implementer === 'codex' ? 'claude-code' : v.implementer === 'claude-code' ? 'codex' : 'mock');

/** Each of these needs a token limit. */
export const providersOf = (variants: VariantForm[]) => [
  ...new Set(variants.flatMap((v) => [v.implementer, reviewerOf(v)])),
];

const positive = (text: string) => Number(text) > 0;

/** A run does not start without a complete budget. */
export const complete = (f: RunForm) =>
  Boolean(f.dataset) &&
  [f.repetitions, f.usd, f.executions, f.minutes].every(positive) &&
  providersOf(f.variants).every((p) => positive(f.tokens[p] ?? ''));

export function runRequest(f: RunForm) {
  const [dataset, version] = f.dataset.split('@');
  const used = new Map<string, number>();
  return {
    dataset,
    version,
    ...(f.split ? { split: f.split } : {}),
    repetitions: Number(f.repetitions),
    variants: f.variants.map((v) => {
      const n = (used.get(v.implementer) ?? 0) + 1;
      used.set(v.implementer, n);
      const model = v.model.trim();
      return {
        name: n === 1 ? v.implementer : `${v.implementer}-${n}`,
        implementer: v.implementer,
        ...(v.reviewer ? { reviewer: v.reviewer } : {}),
        ...(model && v.implementer !== 'mock' ? { models: { [v.implementer]: { model } } } : {}),
      };
    }),
    budget: {
      usd: Number(f.usd),
      tokens: Object.fromEntries(providersOf(f.variants).map((p) => [p, Number(f.tokens[p])])),
      executions: Number(f.executions),
      minutes: Number(f.minutes),
    },
  };
}

export const rangeText = (r: Range | null, format: (n: number) => string) =>
  r ? `${format(r.expected)} (${format(r.low)} to ${format(r.high)})` : 'cannot be estimated yet';
