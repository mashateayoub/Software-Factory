import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/api';
import { tokens, usd } from '@/format';
import {
  LIVE,
  complete,
  emptyForm,
  newVariant,
  providersOf,
  rangeText,
  runRequest,
  type Dataset,
  type Estimate,
  type Run,
  type RunDetail,
  type RunForm,
  type VariantForm,
} from '@/benchmarks';
import { Filter } from './Metrics';

const DEFAULT = 'default';
const PROVIDERS: Array<[string, string]> = [
  ['codex', 'Codex'],
  ['claude-code', 'Claude Code'],
  ['mock', 'Mock (test runs)'],
];
const nameOf = (id: string) => PROVIDERS.find(([p]) => p === id)?.[1] ?? id;

function Field(props: { label: string; value: string; onChange: (v: string) => void; type?: 'text' }) {
  return (
    <label className="grid min-w-0 gap-1">
      <span className="text-xs text-muted-foreground">{props.label}</span>
      <Input
        className="w-40"
        type={props.type ?? 'number'}
        min={0}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}

function EstimatePanel({ estimate, form }: { estimate: Estimate; form: RunForm }) {
  const rows: Array<[string, string, string]> = [
    ['Executions', rangeText(estimate.executions, String), form.executions],
    ['Money', rangeText(estimate.usd, usd), usd(Number(form.usd))],
    ['Minutes', rangeText(estimate.minutes, String), form.minutes],
    ...providersOf(form.variants).map((p): [string, string, string] => [
      `${nameOf(p)} tokens`,
      rangeText(estimate.tokens[p] ?? null, tokens),
      tokens(Number(form.tokens[p])),
    ]),
  ];
  return (
    <div className="grid gap-2 rounded-md border p-3" role="region" aria-label="Estimate">
      <p className="text-sm">
        {estimate.attempts} attempts. The run stops at whichever limit it reaches first.
      </p>
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)_max-content] gap-x-4 gap-y-1 text-sm">
        {rows.map(([what, expected, limit]) => (
          <div key={what} className="contents">
            <dt className="text-muted-foreground">{what}</dt>
            <dd className="tabular-nums">{expected}</dd>
            <dd className="text-muted-foreground tabular-nums">limit {limit}</dd>
          </div>
        ))}
      </dl>
      {estimate.notes.map((n) => (
        <p key={n} className="text-xs text-muted-foreground">
          {n}
        </p>
      ))}
    </div>
  );
}

function NewRun({ datasets, onStarted }: { datasets: Dataset[]; onStarted: (id: string) => void }) {
  const [form, setForm] = useState<RunForm>(emptyForm);
  // Only the estimate of what is on the screen can be confirmed: any change drops it.
  const [asked, setAsked] = useState<{ form: RunForm; estimate: Estimate } | null>(null);
  const estimate = asked?.form === form ? asked.estimate : null;
  const set = (patch: Partial<RunForm>) => setForm((f) => ({ ...f, ...patch }));
  const variant = (i: number, patch: Partial<VariantForm>) =>
    set({ variants: form.variants.map((v, j) => (i === j ? { ...v, ...patch } : v)) });
  const onError = (e: Error) => toast.error(e.message);
  const ask = useMutation({
    mutationFn: (f: RunForm) => api.post<Estimate>('/evaluations/estimate', runRequest(f)),
    onSuccess: (data, sent) => setAsked({ form: sent, estimate: data }),
    onError,
  });
  const start = useMutation({
    mutationFn: () => api.post<Run>('/evaluations/runs', runRequest(form)),
    onSuccess: (run) => {
      setAsked(null);
      onStarted(run.id);
    },
    onError,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>New run</CardTitle>
        <CardDescription>
          A run uses provider quota unless every provider is the mock. It needs every limit.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap gap-3">
          <Filter
            label="Dataset"
            value={form.dataset}
            options={datasets
              .filter((d) => !d.problem)
              .map((d) => [
                `${d.name}@${d.version}`,
                `${d.name} ${d.version} (${d.cases} ${d.cases === 1 ? 'case' : 'cases'})`,
              ])}
            onChange={(v) => set({ dataset: v })}
          />
          <Filter
            label="Cases"
            value={form.split || DEFAULT}
            options={[
              [DEFAULT, 'All'],
              ['dev', 'Development split'],
              ['held-out', 'Held-out split'],
            ]}
            onChange={(v) => set({ split: v === DEFAULT ? '' : (v as RunForm['split']) })}
          />
          <Field label="Repetitions" value={form.repetitions} onChange={(v) => set({ repetitions: v })} />
        </div>
        {form.variants.map((v, i) => (
          <div key={i} className="flex flex-wrap items-end gap-3">
            <Filter
              label={`Implementer ${i + 1}`}
              value={v.implementer}
              options={PROVIDERS}
              onChange={(p) => variant(i, { implementer: p })}
            />
            <Filter
              label={`Reviewer ${i + 1}`}
              value={v.reviewer || DEFAULT}
              options={[[DEFAULT, 'The other provider'], ...PROVIDERS]}
              onChange={(p) => variant(i, { reviewer: p === DEFAULT ? '' : p })}
            />
            <Field
              type="text"
              label={`Model ${i + 1} (optional)`}
              value={v.model}
              onChange={(model) => variant(i, { model })}
            />
            {form.variants.length > 1 && (
              <Button
                variant="ghost"
                onClick={() => set({ variants: form.variants.filter((_, j) => j !== i) })}
              >
                Remove
              </Button>
            )}
          </div>
        ))}
        {form.variants.length < 4 && (
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => set({ variants: [...form.variants, newVariant('claude-code')] })}
          >
            Compare with another
          </Button>
        )}
        <div className="flex flex-wrap gap-3">
          <Field label="Money limit (USD)" value={form.usd} onChange={(v) => set({ usd: v })} />
          {providersOf(form.variants).map((p) => (
            <Field
              key={p}
              label={`${nameOf(p)} token limit`}
              value={form.tokens[p] ?? ''}
              onChange={(v) => set({ tokens: { ...form.tokens, [p]: v } })}
            />
          ))}
          <Field label="Execution limit" value={form.executions} onChange={(v) => set({ executions: v })} />
          <Field label="Minute limit" value={form.minutes} onChange={(v) => set({ minutes: v })} />
        </div>
        {estimate && <EstimatePanel estimate={estimate} form={form} />}
        <div className="flex gap-2">
          <Button
            variant={estimate ? 'outline' : 'default'}
            disabled={!complete(form) || ask.isPending}
            onClick={() => ask.mutate(form)}
          >
            Show estimate
          </Button>
          {estimate && (
            <Button disabled={start.isPending} onClick={() => start.mutate()}>
              Start run
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Detail({ id }: { id: string }) {
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['evaluations', 'run', id],
    queryFn: () => api.get<RunDetail>(`/evaluations/runs/${id}`),
    refetchInterval: (q) => (LIVE.includes(q.state.data?.run.status ?? '') ? 5_000 : false),
  });
  const run = detail.data?.run;
  const report = useQuery({
    queryKey: ['evaluations', 'report', id, run?.status, detail.data?.progress.scored],
    queryFn: () => api.get<{ markdown: string }>(`/evaluations/runs/${id}/report?format=markdown`),
    enabled: Boolean(run),
  });
  const cancel = useMutation({
    mutationFn: () => api.post<Run>(`/evaluations/runs/${id}/cancel`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['evaluations'] }),
    onError: (e: Error) => toast.error(e.message),
  });
  if (!detail.data || !run) return null;
  const { progress, used } = detail.data;
  return (
    <div className="grid gap-2 border-t p-3">
      <p className="text-sm tabular-nums">
        {progress.scored} scored, {progress.notScored} not scored, {progress.pending} to do. Used{' '}
        {usd(used.usd)}, {used.executions} executions.
        {run.stopReason ? ` ${run.stopReason}` : ''}
      </p>
      {LIVE.includes(run.status) && (
        <Button variant="outline" size="sm" className="justify-self-start" onClick={() => cancel.mutate()}>
          Cancel run
        </Button>
      )}
      {report.data && (
        <pre
          tabIndex={0}
          aria-label="Report"
          className="max-h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap"
        >
          {report.data.markdown}
        </pre>
      )}
    </div>
  );
}

export function Benchmarks() {
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const datasets = useQuery({
    queryKey: ['evaluations', 'datasets'],
    queryFn: () => api.get<Dataset[]>('/evaluations/datasets'),
  });
  const runs = useQuery({
    queryKey: ['evaluations', 'runs'],
    queryFn: () => api.get<Run[]>('/evaluations/runs'),
    refetchInterval: (q) => (q.state.data?.some((r) => LIVE.includes(r.status)) ? 5_000 : false),
  });
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto grid max-w-5xl gap-4 p-4">
        <div>
          <h1 className="text-lg font-semibold">Benchmarks</h1>
          <p className="text-sm text-muted-foreground">
            Run a fixed set of cases against providers and compare what they deliver.
          </p>
        </div>
        <NewRun
          datasets={datasets.data ?? []}
          onStarted={(id) => {
            setOpen(id);
            void qc.invalidateQueries({ queryKey: ['evaluations', 'runs'] });
          }}
        />
        <Card>
          <CardHeader>
            <CardTitle>Runs</CardTitle>
          </CardHeader>
          <CardContent>
            {runs.data?.length === 0 && <p className="text-sm text-muted-foreground">No runs yet.</p>}
            <ul className="divide-y" aria-label="Benchmark runs">
              {runs.data?.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    aria-expanded={open === r.id}
                    className="flex w-full flex-wrap items-center gap-3 rounded-sm px-1 py-2 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    onClick={() => setOpen(open === r.id ? null : r.id)}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {r.dataset} {r.version}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {new Date(r.createdAt).toLocaleString()}
                    </span>
                    <Badge variant="outline">{r.status}</Badge>
                  </button>
                  {open === r.id && <Detail id={r.id} />}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
