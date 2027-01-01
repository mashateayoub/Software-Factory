// What the metrics page does with the numbers of `/metrics/outcomes` (definitions: docs/metrics.md).

export interface MetricPoint {
  from: string;
  value: number | null;
  n: number;
  tasks: number;
}
export interface Metric {
  id: string;
  title: string;
  unit: 'ms' | 'ratio' | 'count' | 'usd' | 'tokens';
  better: 'higher' | 'lower';
  about: string;
  value: number | null;
  n: number;
  tasks: number;
  coverage?: { known: number; total: number; missing: Record<string, number> };
  trend?: MetricPoint[];
}
export interface OutcomeReport {
  metrics: Metric[];
  separate: Record<string, number>;
}
export interface MetricTaskList {
  tasks: number;
  items: Array<{ taskId: string; key: string; title: string; state: string; value: number }>;
}
export interface OutcomeFilters {
  project: string;
  /** 0 = all time. */
  days: number;
  provider: string;
  kind: string;
  risk: string;
}

export function formatMetric(value: number | null, unit: Metric['unit']): string {
  if (value === null) return '–';
  if (unit === 'ratio') return `${Math.round(value * 100)}%`;
  if (unit === 'usd') return `$${value.toFixed(2)}`;
  if (unit === 'ms') {
    const min = value / 60_000;
    if (min < 60) return `${min.toFixed(1)} min`;
    return min < 2_880 ? `${(min / 60).toFixed(1)} h` : `${(min / 1_440).toFixed(1)} d`;
  }
  if (unit === 'tokens' && value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** With fewer tasks than this, one task moves a value a lot. */
export const SMALL_SAMPLE = 10;
export const smallSample = (m: Metric) => m.value !== null && m.tasks < SMALL_SAMPLE;

export function costNote(m: Metric): string | null {
  const c = m.coverage;
  if (!c || c.known === c.total) return null;
  const without = c.total - c.known;
  return c.missing.codex
    ? `Excludes Codex, which reports tokens only (${c.missing.codex} of ${c.total} executions have no price).`
    : `${without} of ${c.total} executions reported no price.`;
}

/** The query of the API. The range starts at midnight UTC, so that it does not change with every look. */
export function outcomeSearch(f: OutcomeFilters, now = Date.now()): string {
  const q = new URLSearchParams();
  for (const key of ['project', 'provider', 'kind', 'risk'] as const) if (f[key]) q.set(key, f[key]);
  if (f.days) {
    const from = new Date(now - f.days * 86_400_000);
    from.setUTCHours(0, 0, 0, 0);
    q.set('from', from.toISOString());
  }
  return q.toString();
}

/** Points of a small trend line in a box of `width` × `height`; empty when there is no line to draw. */
export function sparkline(points: readonly MetricPoint[], width: number, height: number) {
  const known = points.flatMap((p) => (p.value === null ? [] : [{ ...p, value: p.value }]));
  if (known.length < 2) return [];
  const values = known.map((p) => p.value);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  // By date, not by position in the list: time with nothing measured takes its room.
  const times = known.map((p) => Date.parse(p.from));
  const [first, last] = [times[0]!, times.at(-1)!];
  return known.map((p, i) => ({
    ...p,
    x: ((times[i]! - first) / (last - first)) * width,
    y: high === low ? height / 2 : height - ((p.value - low) / (high - low)) * height,
  }));
}
