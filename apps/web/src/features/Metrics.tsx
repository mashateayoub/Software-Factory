import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/api';
import type { Project } from '@/model';
import {
  costNote,
  formatMetric,
  outcomeSearch,
  smallSample,
  sparkline,
  SMALL_SAMPLE,
  type Metric,
  type MetricTaskList,
  type OutcomeFilters,
  type OutcomeReport,
} from '@/outcomes';

const OVERVIEW = [
  'first_pass_rate',
  'repair_cycles',
  'lead_time',
  'cost_per_merged_task',
  'human_intervention_rate',
];
/** A select cannot have an empty value. */
const ALL = 'all';
const RANGES: Array<[number, string]> = [
  [7, 'Last 7 days'],
  [30, 'Last 30 days'],
  [90, 'Last 90 days'],
  [0, 'All time'],
];
const KINDS = ['feature', 'fix', 'refactor', 'security', 'docs', 'test'];
const RISKS = ['low', 'medium', 'high', 'critical'];
const PROVIDERS: Array<[string, string]> = [
  ['codex', 'Codex'],
  ['claude-code', 'Claude Code'],
  ['mock', 'Mock (test runs)'],
];

export function Filter(props: {
  label: string;
  value: string;
  options: Array<[string, string]>;
  onChange: (v: string) => void;
}) {
  return (
    <div className="grid min-w-0 gap-1">
      <Label className="text-xs text-muted-foreground">{props.label}</Label>
      <Select value={props.value} onValueChange={props.onChange}>
        <SelectTrigger className="w-40" aria-label={props.label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {props.options.map(([value, text]) => (
            <SelectItem key={value} value={value}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Trend({ metric }: { metric: Metric }) {
  const points = sparkline(metric.trend ?? [], 120, 28);
  if (!points.length) return <p className="h-9 text-xs text-muted-foreground">No trend yet</p>;
  const say = (p: (typeof points)[number]) =>
    `${p.from.slice(0, 10)}: ${formatMetric(p.value, metric.unit)} (${p.n} samples)`;
  return (
    <svg
      viewBox="-3 -3 126 34"
      className="h-9 w-full max-w-48 text-primary"
      role="img"
      aria-label={`Trend of ${metric.title}: from ${say(points[0]!)} to ${say(points.at(-1)!)}`}
    >
      <polyline
        points={points.map((p) => `${p.x},${p.y}`).join(' ')}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {points.map((p) => (
        <circle key={p.from} cx={p.x} cy={p.y} r="3" fill="currentColor">
          <title>{say(p)}</title>
        </circle>
      ))}
    </svg>
  );
}

function Value({ metric, onOpen }: { metric: Metric; onOpen: () => void }) {
  const note = metric.unit === 'usd' ? costNote(metric) : null;
  return (
    <Card role="region" aria-label={metric.title} className="gap-3">
      <CardHeader>
        <CardDescription>{metric.title}</CardDescription>
        <CardTitle className="text-3xl tabular-nums">
          <button
            type="button"
            className="rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:no-underline"
            aria-label={`${metric.title}: ${formatMetric(metric.value, metric.unit)}. Show the tasks behind it`}
            disabled={metric.value === null}
            onClick={onOpen}
          >
            {formatMetric(metric.value, metric.unit)}
          </button>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2 text-xs text-muted-foreground">
        <p className="flex flex-wrap items-center gap-2">
          <span className="tabular-nums">
            {metric.value === null ? 'No data for these filters' : `${metric.tasks} tasks, n = ${metric.n}`}
          </span>
          {smallSample(metric) && (
            <Badge variant="outline" title={`Fewer than ${SMALL_SAMPLE} tasks`}>
              Small sample
            </Badge>
          )}
          <span>{metric.better === 'higher' ? 'Higher is better' : 'Lower is better'}</span>
        </p>
        <Trend metric={metric} />
        <p>{metric.about}</p>
        {note && <p className="font-medium text-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}

function Tasks(props: {
  metric: Metric;
  search: string;
  onClose: () => void;
  onOpenTask: (id: string) => void;
}) {
  const { metric } = props;
  const list = useQuery({
    queryKey: ['metrics', 'tasks', metric.id, props.search],
    queryFn: () => api.get<MetricTaskList>(`/metrics/outcomes/${metric.id}/tasks?${props.search}`),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{metric.title}</DialogTitle>
          <DialogDescription>
            {list.data ? `${list.data.tasks} tasks behind this value` : 'Loading'}
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y overflow-y-auto" aria-label="Tasks behind the value">
          {list.data?.items.map((t) => (
            <li key={t.taskId}>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-sm px-1 py-2 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                onClick={() => {
                  props.onClose();
                  props.onOpenTask(t.taskId);
                }}
              >
                <span className="font-mono text-xs text-muted-foreground">{t.key}</span>
                <span className="min-w-0 flex-1 truncate">{t.title}</span>
                <span className="text-xs text-muted-foreground">{t.state.toLowerCase()}</span>
                <span className="tabular-nums">{formatMetric(t.value, metric.unit)}</span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export function Metrics(props: { projects: Project[]; projectId: string; onOpenTask: (id: string) => void }) {
  const [filters, setFilters] = useState<OutcomeFilters>({
    project: props.projectId,
    days: 30,
    provider: '',
    kind: '',
    risk: '',
  });
  const [open, setOpen] = useState<Metric | null>(null);
  const set = (patch: Partial<OutcomeFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const pick = (v: string) => (v === ALL ? '' : v);
  const search = outcomeSearch(filters);
  const bucket = filters.days && filters.days <= 30 ? 'day' : 'week';
  const report = useQuery({
    queryKey: ['metrics', search, bucket],
    queryFn: () => api.get<OutcomeReport>(`/metrics/outcomes?${search}&bucket=${bucket}`),
  });
  const shown = OVERVIEW.flatMap((id) => report.data?.metrics.find((m) => m.id === id) ?? []);
  const empty = report.data && report.data.metrics.every((m) => m.value === null);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto grid max-w-5xl gap-4 p-4">
        <div>
          <h1 className="text-lg font-semibold">Outcomes</h1>
          <p className="text-sm text-muted-foreground">
            How the factory's work turned out. Select a value to see the tasks behind it.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Filter
            label="Metrics project"
            value={filters.project || ALL}
            options={[[ALL, 'All projects'], ...props.projects.map((p): [string, string] => [p.id, p.name])]}
            onChange={(v) => set({ project: pick(v) })}
          />
          <Filter
            label="Time range"
            value={String(filters.days)}
            options={RANGES.map(([d, text]) => [String(d), text])}
            onChange={(v) => set({ days: Number(v) })}
          />
          <Filter
            label="Provider"
            value={filters.provider || ALL}
            options={[[ALL, 'All providers'], ...PROVIDERS]}
            onChange={(v) => set({ provider: pick(v) })}
          />
          <Filter
            label="Task kind"
            value={filters.kind || ALL}
            options={[[ALL, 'All kinds'], ...KINDS.map((k): [string, string] => [k, k])]}
            onChange={(v) => set({ kind: pick(v) })}
          />
          <Filter
            label="Risk"
            value={filters.risk || ALL}
            options={[[ALL, 'All risks'], ...RISKS.map((k): [string, string] => [k, k])]}
            onChange={(v) => set({ risk: pick(v) })}
          />
        </div>
        {report.error && (
          <p role="alert" className="text-sm text-status-stopped">
            {report.error.message}
          </p>
        )}
        {empty && (
          <p role="status" className="text-sm text-muted-foreground">
            No finished work matches these filters yet. A task counts once it is completed or has stopped.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((m) => (
            <Value key={m.id} metric={m} onOpen={() => setOpen(m)} />
          ))}
        </div>
      </div>
      {open && (
        <Tasks metric={open} search={search} onClose={() => setOpen(null)} onOpenTask={props.onOpenTask} />
      )}
    </div>
  );
}
