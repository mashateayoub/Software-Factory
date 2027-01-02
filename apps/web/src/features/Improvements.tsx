import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { api } from '@/api';

interface Pattern {
  id: string;
  title: string;
  summary: string;
  taskIds: string[];
  confidence: string;
  status: string;
  size: { tasks: number; executions: number; costUsd: number | null };
}
interface Proposal {
  id: string;
  title: string;
  target: string;
  author: string;
  state: string;
  stateReason: string | null;
}
interface Detail extends Proposal {
  hypothesis: string;
  metric: string | null;
  expected: { direction: string; by: number } | null;
  risks: string;
  rollback: string;
  diff: string;
  pattern: Pattern | null;
  missing: string[];
  stale: boolean;
}

const OPEN = ['draft', 'experiment', 'evaluated', 'approved'];

function Diff({ text }: { text: string }) {
  return (
    <pre className="overflow-x-auto rounded-md border p-3 font-mono text-xs leading-5 whitespace-pre-wrap">
      {text.split('\n').map((line, i) => (
        <div
          key={i}
          className={cn(
            line.startsWith('+') && 'bg-status-clear/10',
            line.startsWith('-') && 'bg-status-stopped/10',
          )}
        >
          {line || ' '}
        </div>
      ))}
    </pre>
  );
}

function Evidence({ pattern, onOpenTask }: { pattern: Pattern; onOpenTask: (id: string) => void }) {
  const { tasks, executions, costUsd } = pattern.size;
  return (
    <div className="grid gap-1 text-sm">
      <p>{pattern.summary}</p>
      <p className="text-xs text-muted-foreground">
        {tasks} tasks · {executions} executions ·{' '}
        {costUsd === null ? 'no price reported' : `$${costUsd.toFixed(2)} reported`} · {pattern.confidence}{' '}
        confidence
      </p>
      <div className="flex flex-wrap gap-2">
        {pattern.taskIds.map((id, i) => (
          <Button key={id} variant="link" size="sm" className="h-auto p-0" onClick={() => onOpenTask(id)}>
            Task {i + 1}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** A reason is asked for before something is dismissed or rejected. */
function WithReason({ label, onSubmit }: { label: string; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim()) onSubmit(reason.trim());
      }}
    >
      <Input
        aria-label={`Reason to ${label.toLowerCase()}`}
        placeholder="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <Button type="submit" variant="outline" size="sm" disabled={!reason.trim()}>
        {label}
      </Button>
    </form>
  );
}

interface Experiment {
  run: {
    id: string;
    split: string;
    status: string;
    dataset: string;
    version: string;
    implementer: string;
    reviewer: string;
  };
  rule: { metric: string; minImprovement: number; maxCostIncrease: number };
  differences: string[];
  decision: { outcome: string; failedLimits: string[]; why: string; cases: number } | null;
  passed: boolean;
}

/** What a person reads before approving: the change tested, the rule fixed beforehand and the result. */
function Experiments({ list }: { list: Experiment[] }) {
  if (!list.length)
    return (
      <p className="text-sm text-muted-foreground">
        Not tried yet. Start an experiment with <code>factory improve experiment</code>; it uses quota.
      </p>
    );
  return (
    <ul className="grid gap-2">
      {list.map((e) => (
        <li key={e.run.id} className="grid gap-1 rounded-md border p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{e.run.split}</Badge>
            <span className="font-medium">{e.decision?.outcome ?? e.run.status}</span>
            <span className="ml-auto text-xs text-muted-foreground">
              {e.run.dataset}@{e.run.version} · {e.run.implementer} implements, {e.run.reviewer} reviews
            </span>
          </div>
          {e.decision && <p>{e.decision.why}</p>}
          {e.decision?.failedLimits.map((limit) => (
            <p key={limit} className="text-status-stopped">
              Fails a limit: {limit}
            </p>
          ))}
          <p className="text-xs text-muted-foreground">
            Rule: {e.rule.metric} better by at least {e.rule.minImprovement}; no security case failed, no
            extra broken check, cost at most {Math.round(e.rule.maxCostIncrease * 100)}% higher. Changed:{' '}
            {e.differences.join('; ')}
          </p>
        </li>
      ))}
    </ul>
  );
}

function ProposalDetail({ id, onOpenTask }: { id: string; onOpenTask: (id: string) => void }) {
  const client = useQueryClient();
  const detail = useQuery({
    queryKey: ['improvement', id],
    queryFn: () => api.get<Detail>(`/improvements/${id}`),
  });
  const reject = useMutation({
    mutationFn: (reason: string) => api.post(`/improvements/${id}/reject`, { reason }),
    onSuccess: () => client.invalidateQueries(),
    onError: (e) => toast.error(e.message),
  });
  const experiments = useQuery({
    queryKey: ['improvement', id, 'experiments'],
    queryFn: () => api.get<Experiment[]>(`/improvements/${id}/experiments`),
  });
  const decide = useMutation({
    mutationFn: (step: 'approve' | 'promote') => api.post(`/improvements/${id}/${step}`, {}),
    onSuccess: () => client.invalidateQueries(),
    onError: (e) => toast.error(e.message),
  });
  const p = detail.data;
  if (!p) return null;
  const supported = experiments.data?.some((e) => e.passed);
  const facts: Array<[string, string]> = [
    ['Hypothesis', p.hypothesis],
    ['Expected', p.metric && p.expected ? `${p.metric} to ${p.expected.direction} by ${p.expected.by}` : ''],
    ['Risks', p.risks],
    ['Rollback', p.rollback],
    ['Reason', p.stateReason ?? ''],
  ];
  return (
    <div className="grid gap-3 border-t pt-3">
      {p.missing.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Before it can be tried it needs {p.missing.join(', ')}.
        </p>
      )}
      {p.stale && (
        <p className="text-sm text-status-stopped">The template has changed since this was written.</p>
      )}
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {p.pattern && <Evidence pattern={p.pattern} onOpenTask={onOpenTask} />}
      <Diff text={p.diff} />
      {experiments.data && <Experiments list={experiments.data} />}
      {p.state === 'evaluated' && supported && (
        <Button size="sm" className="justify-self-start" onClick={() => decide.mutate('approve')}>
          Approve this exact change
        </Button>
      )}
      {p.state === 'approved' && (
        <Button size="sm" className="justify-self-start" onClick={() => decide.mutate('promote')}>
          Promote for new runs
        </Button>
      )}
      {OPEN.includes(p.state) && <WithReason label="Reject" onSubmit={(r) => reject.mutate(r)} />}
    </div>
  );
}

export function Improvements(props: { projectId: string; onOpenTask: (id: string) => void }) {
  const client = useQueryClient();
  const [shown, setShown] = useState<string | null>(null);
  const patterns = useQuery({
    queryKey: ['patterns', props.projectId],
    queryFn: () => api.get<Pattern[]>(`/patterns?project=${props.projectId}`),
  });
  const proposals = useQuery({
    queryKey: ['improvements'],
    queryFn: () => api.get<Proposal[]>('/improvements'),
  });
  const done = () => client.invalidateQueries();
  const analyze = useMutation({
    mutationFn: () => api.post('/patterns/analyze', { project: props.projectId }),
    onSuccess: done,
    onError: (e) => toast.error(e.message),
  });
  const dismiss = useMutation({
    mutationFn: (v: { id: string; reason: string }) =>
      api.post(`/patterns/${v.id}/dismiss`, { reason: v.reason }),
    onSuccess: done,
    onError: (e) => toast.error(e.message),
  });
  const open = (patterns.data ?? []).filter((p) => p.status === 'open');
  return (
    <div className="h-full overflow-auto p-4">
      <div className="mx-auto grid max-w-3xl gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Recurring problems</CardTitle>
            <CardDescription>Found from this project’s records. No agent is asked.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Button
              variant="outline"
              size="sm"
              className="justify-self-start"
              disabled={analyze.isPending}
              onClick={() => analyze.mutate()}
            >
              Look now
            </Button>
            {!open.length && <p className="text-sm text-muted-foreground">Nothing recurring found.</p>}
            {open.map((p) => (
              <div key={p.id} className="grid gap-2 border-t pt-3">
                <h3 className="text-sm font-medium">{p.title}</h3>
                <Evidence pattern={p} onOpenTask={props.onOpenTask} />
                <WithReason label="Dismiss" onSubmit={(reason) => dismiss.mutate({ id: p.id, reason })} />
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Proposals</CardTitle>
            <CardDescription>
              Changes to prompts and rules. None of them affects a run until it is evaluated and a person
              promotes it. Write one with <code>factory improve create</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            {!proposals.data?.length && <p className="text-sm text-muted-foreground">No proposals.</p>}
            {proposals.data?.map((p) => (
              <div key={p.id} className="grid gap-2 rounded-md border p-3">
                <button
                  type="button"
                  className="flex flex-wrap items-center gap-2 text-left text-sm"
                  aria-expanded={shown === p.id}
                  onClick={() => setShown(shown === p.id ? null : p.id)}
                >
                  <span className="font-medium">{p.title}</span>
                  <Badge variant="outline">{p.state.replace('_', ' ')}</Badge>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {p.target} · {p.author}
                  </span>
                </button>
                {shown === p.id && <ProposalDetail id={p.id} onOpenTask={props.onOpenTask} />}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
