import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api, type ApiError } from '@/api';
import { clock, criterion, describeEvent, shortSha, tokens, usd } from '@/format';
import { toneOf } from '@/line';
import {
  PLANNING_MODES,
  type ContextPreview,
  type FactoryEvent,
  type Task,
  type TaskDetail,
  type TaskDiff,
} from '@/model';
import { DiffView } from './DiffView';
import { OpenFindings } from './Findings';
import { TaskPolicy } from './TaskPolicy';
import { Choice } from './Quality';
import { RiskBadge, StatusBadge, WaitingNote } from './status';

/** Its planning can still change. */
const NOT_STARTED = new Set(['SPECIFIED', 'PLANNED', 'READY', 'BLOCKED']);

/** Who checks a criterion can still change. */
const CRITERIA_OPEN = new Set([
  ...NOT_STARTED,
  'FAILED',
  'PAUSED',
  'TIMED_OUT',
  'BUDGET_EXHAUSTED',
  'POLICY_VIOLATION',
]);

const RETRYABLE = new Set([
  'FAILED',
  'BLOCKED',
  'TIMED_OUT',
  'BUDGET_EXHAUSTED',
  'POLICY_VIOLATION',
  'PAUSED',
  'MERGE_CONFLICT',
]);

export function TaskSheet(props: {
  taskId: string | null;
  tasks: ReadonlyMap<string, Task>;
  events: FactoryEvent[];
  onClose: () => void;
}) {
  // Non-modal: the board stays visible and live while a task is open.
  return (
    <Sheet modal={false} open={!!props.taskId} onOpenChange={(open) => !open && props.onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-2xl">
        {props.taskId && <TaskDetailView taskId={props.taskId} tasks={props.tasks} events={props.events} />}
      </SheetContent>
    </Sheet>
  );
}

function TaskDetailView(props: { taskId: string; tasks: ReadonlyMap<string, Task>; events: FactoryEvent[] }) {
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['task', props.taskId],
    queryFn: () => api.get<TaskDetail>(`/tasks/${props.taskId}`),
  });
  const diff = useQuery({
    queryKey: ['diff', props.taskId],
    queryFn: () => api.get<TaskDiff>(`/tasks/${props.taskId}/diff`),
  });
  const act = useMutation<unknown, ApiError, string>({
    mutationFn: (verb) => api.post(`/tasks/${props.taskId}/${verb}`, {}),
    onSuccess: (_d, verb) => {
      toast.success(`${verb[0]!.toUpperCase()}${verb.slice(1)} requested`);
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });

  const d = detail.data;
  if (!d)
    return (
      <SheetHeader>
        <SheetTitle>{detail.error ? 'Could not load task' : 'Loading…'}</SheetTitle>
        <SheetDescription>{detail.error ? (detail.error as Error).message : ''}</SheetDescription>
        {!detail.error && <Skeleton className="h-40 w-full" />}
      </SheetHeader>
    );
  const t = d.task;
  const lastGate = d.gates.at(-1);
  const stopping = d.gates
    .filter((g) => g.runNumber === lastGate?.runNumber && g.cycle === lastGate.cycle)
    .flatMap((g) => (g.result.status === 'FAILED' ? (g.result.findings ?? []) : []));
  const agent = props.events.filter((e) => e.taskId === t.id && e.type === 'agent.event').slice(0, 8);
  return (
    <>
      <SheetHeader className="gap-2 border-b p-6">
        <p className="font-mono text-xs text-muted-foreground">{t.key}</p>
        <SheetTitle className="text-xl">{t.title}</SheetTitle>
        <SheetDescription>{t.objective}</SheetDescription>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge state={t.state} />
          <RiskBadge risk={t.risk} />
          {d.running && <Badge variant="secondary">Agent working</Badge>}
        </div>
        <div className="flex flex-wrap gap-2 pt-2">
          {t.state === 'READY' && (
            <Button size="sm" onClick={() => act.mutate('run')} disabled={act.isPending}>
              Run
            </Button>
          )}
          {toneOf(t.state) === 'live' && t.state !== 'MERGING' && (
            <Button size="sm" variant="outline" onClick={() => act.mutate('cancel')} disabled={act.isPending}>
              Cancel
            </Button>
          )}
          {RETRYABLE.has(t.state) && <RetryDialog task={t} />}
          {(t.state === 'APPROVED' || t.state === 'MERGING') && (
            <Button size="sm" onClick={() => act.mutate('merge')} disabled={act.isPending}>
              {t.state === 'MERGING' ? 'Check merge' : 'Merge'}
            </Button>
          )}
          {t.state === 'APPROVAL_PENDING' && (
            <p className="text-sm text-muted-foreground">Waiting for approval in the Approvals panel.</p>
          )}
        </div>
        <WaitingNote waiting={t.waiting} pending={act.isPending} onContinue={() => act.mutate('run')} />
      </SheetHeader>

      <Tabs defaultValue="overview" className="p-6">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="changes">
            Changes{diff.data?.files.length ? ` (${diff.data.files.length})` : ''}
          </TabsTrigger>
          <TabsTrigger value="executions">Executions</TabsTrigger>
          <TabsTrigger value="review">Review</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="grid gap-6 pt-4">
          <TaskPolicy task={t} />
          <OpenFindings
            projectId={t.projectId}
            source={{ taskId: t.id }}
            findings={stopping}
            next="Retry the task to continue."
          />
          <dl className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-2 text-sm">
            <Row label="Agents">
              {t.implementerProvider ?? '—'} implements, {t.reviewerProvider ?? '—'} reviews
            </Row>
            <Row label="Planning">
              <Planning task={t} />
            </Row>
            <Row label="Run">
              #{t.runNumber}, {t.reviewCycles} repair cycle{t.reviewCycles === 1 ? '' : 's'}
            </Row>
            <Row label="Branch">
              <span className="font-mono text-xs">{t.branch ?? '—'}</span>
            </Row>
            <Row label="File scope">
              <span className="font-mono text-xs">{t.allowedPaths.join(', ')}</span>
            </Row>
            <Row label="Acceptance">
              <Criteria task={t} />
            </Row>
            {t.pullRequestUrl && (
              <Row label="Pull request">
                <a
                  href={t.pullRequestUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline"
                >
                  {t.pullRequestUrl.replace(/^https?:\/\//, '')} <ExternalLink className="size-3" />
                </a>
              </Row>
            )}
          </dl>
          <AgentContext taskId={t.id} />
          {agent.length > 0 && (
            <div className="grid gap-2">
              <h3 className="text-sm font-medium">Live agent activity</h3>
              <ol className="rounded-md bg-muted/50 p-3 font-mono text-xs">
                {agent.map((e) => (
                  <li key={e.id} className="truncate">
                    {describeEvent(e, props.tasks)}
                  </li>
                ))}
              </ol>
            </div>
          )}
          <Separator />
          <div className="grid gap-2">
            <h3 className="text-sm font-medium">Timeline</h3>
            <ol className="grid gap-0">
              {[...d.audit].reverse().map((e) => (
                <li key={e.id} className="flex gap-3 border-l py-1.5 pl-4 text-sm">
                  <time
                    className="w-16 shrink-0 font-mono text-xs text-muted-foreground tabular-nums"
                    dateTime={e.at}
                  >
                    {clock(e.at)}
                  </time>
                  <span className="min-w-0 flex-1">{describeEvent(e, props.tasks)}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{e.actor}</span>
                </li>
              ))}
            </ol>
          </div>
        </TabsContent>

        <TabsContent value="changes" className="pt-4">
          {diff.data ? <DiffView diff={diff.data} /> : <Skeleton className="h-32 w-full" />}
        </TabsContent>

        <TabsContent value="executions" className="pt-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Mode</TableHead>
                <TableHead>Agent</TableHead>
                <TableHead>Cycle</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Usage</TableHead>
                <TableHead className="text-right">Started</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.executions.map((x) => {
                const u = x.result?.usage;
                const used = u?.costUsd
                  ? usd(u.costUsd)
                  : u?.inputTokens
                    ? `${tokens((u.inputTokens ?? 0) + (u.outputTokens ?? 0))} tok`
                    : '—';
                return (
                  <TableRow key={x.id}>
                    <TableCell>
                      <span className="capitalize">{x.mode}</span>
                      {x.prompts && (
                        <span className="block text-xs text-muted-foreground">
                          {x.prompts
                            .filter((p) => p.version !== null)
                            .map((p) => `${p.template} v${p.version}`)
                            .join(', ')}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>{x.provider}</TableCell>
                    <TableCell className="tabular-nums">
                      {x.runNumber}.{x.cycle}
                    </TableCell>
                    <TableCell>{x.status.replace('_', ' ')}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{used}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{clock(x.startedAt)}</TableCell>
                  </TableRow>
                );
              })}
              {!d.executions.length && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">
                    No executions yet.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TabsContent>

        <TabsContent value="review" className="grid gap-4 pt-4">
          {t.checks.length > 0 && (
            <ul aria-label="Pipeline checks" className="grid gap-1 text-sm">
              {t.checks.map((c) => (
                <li key={c.name} className="flex items-center gap-2">
                  <Badge variant="outline" className="font-normal">
                    {c.state === 'success' ? 'passed' : c.state === 'failure' ? 'failed' : 'running'}
                  </Badge>
                  {c.url ? (
                    <a href={c.url} target="_blank" rel="noreferrer" className="hover:underline">
                      {c.name}
                    </a>
                  ) : (
                    c.name
                  )}
                </li>
              ))}
            </ul>
          )}
          {d.pipelineFailures.map((f) => (
            <details key={f.runNumber} className="text-sm">
              <summary className="cursor-pointer">
                Run {f.runNumber} failed on the pull request: {f.checks}
              </summary>
              <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-muted/40 p-3 text-xs whitespace-pre-wrap">
                {f.log}
              </pre>
            </details>
          ))}
          {d.gates.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {d.gates.map((g) => (
                <Badge key={g.id} variant="outline" className="font-normal" title={g.result.summary}>
                  Run {g.runNumber}.{g.cycle} · Gate {g.result.gate}:{' '}
                  {g.result.status.toLowerCase().replace('_', ' ')}
                </Badge>
              ))}
            </div>
          )}
          {d.gates
            .filter((g) => g.result.status === 'FAILED' || g.result.status === 'WARNING')
            .map((g) => (
              <p key={g.id} className="border-l-2 pl-3 text-xs break-words text-muted-foreground">
                Run {g.runNumber}.{g.cycle} · {g.result.summary}
              </p>
            ))}
          {!d.reviews.length && <p className="text-sm text-muted-foreground">No independent review yet.</p>}
          {d.reviews.map((r) => (
            <div key={r.id} className="rounded-md border p-4">
              <p className="text-sm font-medium">
                Cycle {r.cycle} · reviewed by {r.provider}:{' '}
                <span
                  className={r.review.verdict === 'approved' ? 'text-status-clear' : 'text-status-stopped'}
                >
                  {r.review.verdict.replace('_', ' ')}
                </span>
              </p>
              {r.review.findings.map((f) => (
                <div
                  key={f.id}
                  className="mt-3 border-l-2 pl-3 text-sm"
                  style={{
                    borderColor:
                      f.severity === 'critical' || f.severity === 'high'
                        ? 'var(--status-stopped)'
                        : undefined,
                  }}
                >
                  <p className="text-xs text-muted-foreground uppercase">
                    {f.severity} · {f.category}
                    {f.file && (
                      <span className="ml-1 font-mono normal-case">
                        {f.file}
                        {f.lineStart ? `:${f.lineStart}` : ''}
                      </span>
                    )}
                  </p>
                  <p>{f.description}</p>
                  {f.recommendation && <p className="text-muted-foreground">{f.recommendation}</p>}
                  {f.late && (
                    <p className="text-xs text-muted-foreground">
                      Raised late, on code that did not change since the last review: it does not block.
                    </p>
                  )}
                  {f.earlier && (
                    <p className="text-xs text-muted-foreground">
                      {f.earlier.relation === 'contradicts' ? 'Contradicts' : 'Repeats'} the earlier finding{' '}
                      <span className="font-mono">{f.earlier.ref}</span>.
                    </p>
                  )}
                  <Verification v={r.verification?.find((v) => v.findingId === f.id)} />
                </div>
              ))}
              {!r.review.findings.length && (
                <p className="mt-1 text-sm text-muted-foreground">No findings.</p>
              )}
            </div>
          ))}
          {d.approvals.map((a) => (
            <p key={a.id} className="text-sm text-muted-foreground">
              Approval {a.status}
              {a.decidedBy ? ` by ${a.decidedBy}` : ''} at{' '}
              <span className="font-mono">{shortSha(a.boundSha)}</span>
            </p>
          ))}
        </TabsContent>
      </Tabs>
    </>
  );
}

/** Start a new run, optionally telling the agents what to do differently. */
function RetryDialog({ task }: { task: Task }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const retry = useMutation<unknown, ApiError>({
    mutationFn: () => api.post(`/tasks/${task.id}/retry`, note.trim() ? { note: note.trim() } : {}),
    onSuccess: () => {
      toast.success('Retry requested');
      setOpen(false);
      setNote('');
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Retry
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), retry.mutate())}>
          <DialogHeader>
            <DialogTitle>Retry {task.key}</DialogTitle>
            <DialogDescription>
              {task.state === 'MERGE_CONFLICT'
                ? 'Starts over from the current target branch. The old branch is kept in the archive.'
                : 'Starts a new run on the same branch, beginning with the problems that stopped the last one.'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="retry-note">Direction for the agents (optional)</Label>
            <Textarea
              id="retry-note"
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
              aria-describedby="retry-note-hint"
            />
            <p id="retry-note-hint" className="text-xs text-muted-foreground">
              Given to both the implementer and the reviewer. It cannot widen the file scope.
            </p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={retry.isPending}>
              Retry
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Planning({ task }: { task: Task }) {
  const qc = useQueryClient();
  const save = useMutation<unknown, ApiError, string>({
    mutationFn: (planning) => api.put(`/tasks/${task.id}/planning`, { planning }),
    onSuccess: () => {
      toast.success('Planning changed');
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });
  if (!NOT_STARTED.has(task.state)) return <span className="capitalize">{task.planning}</span>;
  return (
    <Choice
      label="Planning"
      value={task.planning}
      options={PLANNING_MODES}
      onChange={(p) => save.mutate(p)}
    />
  );
}

/** A criterion no gate can show is marked, so that no review asks for evidence of it. */
function Criteria({ task }: { task: Task }) {
  const qc = useQueryClient();
  const save = useMutation<unknown, ApiError, { criterion: number; person: boolean }>({
    mutationFn: (body) => api.put(`/tasks/${task.id}/criterion`, body),
    onSuccess: (_d, { person }) => {
      toast.success(person ? 'You check this before you approve' : 'Left to the gates and the reviewer');
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <ul className="grid gap-2">
      {task.acceptanceCriteria.map((raw, i) => {
        const { person, text } = criterion(raw);
        return (
          <li key={raw}>
            {text}
            <span className="mt-0.5 flex items-center gap-2">
              {person && <Badge variant="secondary">Checked by a person</Badge>}
              {CRITERIA_OPEN.has(task.state) && (
                <Button
                  size="sm"
                  variant="link"
                  className="h-auto p-0 text-xs text-muted-foreground"
                  aria-label={`${person ? 'Leave to the gates' : 'Check by hand'}: ${text}`}
                  disabled={save.isPending}
                  onClick={() => save.mutate({ criterion: i + 1, person: !person })}
                >
                  {person ? 'Leave to the gates' : 'Check by hand'}
                </Button>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Row(props: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd>{props.children}</dd>
    </>
  );
}

const VERDICT_STYLE = {
  confirmed: 'border-status-stopped/40 text-status-stopped',
  refuted: 'border-status-clear/40 text-status-clear',
  inconclusive: '',
} as const;

/** Independent verification of a blocking finding, when it ran. */
function Verification({
  v,
}: {
  v: NonNullable<TaskDetail['reviews'][number]['verification']>[number] | undefined;
}) {
  if (!v) return null;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <Badge variant="outline" className={`font-normal ${VERDICT_STYLE[v.verdict]}`}>
        {v.verdict === 'confirmed' ? 'Confirmed' : v.verdict === 'refuted' ? 'Refuted' : 'Inconclusive'} by{' '}
        {v.provider}
      </Badge>
      <span>{v.evidence}</span>
    </p>
  );
}

/** What an implementer of this task is given from the knowledge base and history, and why. */
function AgentContext({ taskId }: { taskId: string }) {
  const preview = useQuery({
    queryKey: ['context', taskId],
    queryFn: () => api.get<ContextPreview>(`/tasks/${taskId}/context`),
  });
  const manifest = preview.data?.manifest ?? [];
  return (
    <div className="grid gap-2">
      <h3 className="text-sm font-medium">Context for agents</h3>
      {!manifest.length ? (
        <p className="text-sm text-muted-foreground">
          No project knowledge, related work or code applies to this task.
        </p>
      ) : (
        <ul className="grid gap-1.5" aria-label="Context for agents">
          {manifest.map((m) => (
            <li key={`${m.id} ${m.kind} ${m.title}`} className="flex flex-wrap items-baseline gap-2 text-sm">
              <Badge variant="outline" className="font-normal capitalize">
                {m.source === 'history' ? 'Related task' : m.kind}
              </Badge>
              <span>{m.title}</span>
              <span className="text-xs text-muted-foreground">{m.reason}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
