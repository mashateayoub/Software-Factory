import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, CircleDashed, FileText, Loader2, Pencil, Plus, RotateCcw, ScanSearch, X } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { api, type ApiError } from '@/api';
import { ago, usd, waitingText } from '@/format';
import {
  PLANNING_MODES,
  type Specification,
  type SpecificationDetail,
  type SpecificationStage,
  type SpecificationState,
} from '@/model';
import { SpecificationChanges, SpecificationEditor } from './SpecificationEditor';
import { Choice } from './Quality';
import { DocumentPicker, type PickedDocument } from './DocumentPicker';
import { Field, lines } from './dialogs';
import { Backlog, DesignDetails, DesignReviewFindings, TraceView } from './SpecificationDesign';
import { StatusBadge, WaitingNote } from './status';

const STATE: Record<SpecificationState, { label: string; dot: string }> = {
  DRAFTING: { label: 'Drafting', dot: 'bg-status-live animate-pulse' },
  REVIEW_PENDING: { label: 'Awaiting approval', dot: 'bg-status-attention' },
  APPROVED: { label: 'Approved', dot: 'bg-status-clear' },
  REJECTED: { label: 'Rejected', dot: 'bg-status-idle' },
  FAILED: { label: 'Failed', dot: 'bg-status-stopped' },
  CANCELLED: { label: 'Cancelled', dot: 'bg-status-idle' },
};

function SpecState({ state }: { state: SpecificationState }) {
  return (
    <Badge variant="outline" className="gap-1.5 font-normal">
      <span aria-hidden="true" className={cn('size-2 rounded-full', STATE[state].dot)} />
      {STATE[state].label}
    </Badge>
  );
}

/** The pipeline each specification runs through; optional stages appear only when they ran. */
const PIPELINE: Array<{ stage: SpecificationStage; label: string; optional?: boolean }> = [
  { stage: 'product', label: 'Product manager' },
  { stage: 'analysis', label: 'Analyst review' },
  { stage: 'revision', label: 'Revision', optional: true },
  { stage: 're-analysis', label: 'Re-review', optional: true },
  { stage: 'architecture', label: 'Architect' },
  { stage: 'architecture-repair', label: 'Plan repair', optional: true },
  { stage: 'design-review', label: 'Design review', optional: true },
  { stage: 'design-revision', label: 'Design revision', optional: true },
];

export function Specifications(props: { projectId: string; onOpenTask: (id: string) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ['specs', props.projectId],
    queryFn: () => api.get<Specification[]>(`/specifications?projectId=${props.projectId}`),
  });
  const specs = [...(list.data ?? [])].reverse();
  const current = specs.find((s) => s.id === selected) ?? specs[0] ?? null;

  return (
    <div className="grid h-full min-h-0 grid-cols-[280px_minmax(0,1fr)]">
      <nav aria-label="Specifications" className="flex min-h-0 flex-col border-r">
        <div className="flex items-center justify-between gap-2 border-b p-3">
          <h2 className="text-sm font-medium">Specifications</h2>
          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
            <Plus /> New
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {specs.length === 0 && !list.isLoading && (
            <p className="p-3 text-sm text-muted-foreground">
              Describe an idea: agents turn it into requirements, decisions and a task plan for you to
              approve.
            </p>
          )}
          {specs.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSelected(s.id)}
              aria-current={current?.id === s.id}
              className={cn(
                'grid w-full gap-1 rounded-md px-3 py-2 text-left hover:bg-muted',
                current?.id === s.id && 'bg-muted',
              )}
            >
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-mono">{s.key}</span>
                <span aria-hidden="true" className={cn('size-1.5 rounded-full', STATE[s.state].dot)} />
                {STATE[s.state].label}
              </span>
              <span className="truncate text-sm">{s.title}</span>
              {waitingText(s.waiting) && (
                <span className="text-xs text-muted-foreground">{waitingText(s.waiting)}</span>
              )}
            </button>
          ))}
        </div>
      </nav>
      <section className="min-h-0 overflow-y-auto">
        {current ? (
          <SpecificationPanel key={current.id} id={current.id} onOpenTask={props.onOpenTask} />
        ) : (
          <div className="grid h-full place-items-center p-6">
            <Card className="max-w-md">
              <CardContent className="grid gap-3 py-6 text-sm text-muted-foreground">
                <FileText className="size-5" aria-hidden="true" />
                <p>
                  A product manager agent writes the requirements, an analyst on a different provider
                  critiques them, and an architect proposes decisions and a task graph. Nothing is scheduled
                  until you approve it.
                </p>
                <Button size="sm" className="justify-self-start" onClick={() => setCreating(true)}>
                  <Plus /> New specification
                </Button>
              </CardContent>
            </Card>
          </div>
        )}
      </section>
      <NewSpecificationDialog
        open={creating}
        onOpenChange={setCreating}
        projectId={props.projectId}
        onCreated={(s) => setSelected(s.id)}
      />
    </div>
  );
}

function SpecificationPanel(props: { id: string; onOpenTask: (id: string) => void }) {
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['spec', props.id],
    queryFn: () => api.get<SpecificationDetail>(`/specifications/${props.id}`),
  });
  const [confirm, setConfirm] = useState<number | null>(null); // the revision being approved
  const [planning, setPlanning] = useState('auto');
  const [editing, setEditing] = useState(false);
  const [noteFor, setNoteFor] = useState<'reject' | 'rerun' | null>(null);
  const [note, setNote] = useState('');
  const act = useMutation<
    unknown,
    ApiError,
    {
      verb: 'approve' | 'reject' | 'rerun' | 'cancel' | 'check' | 'continue';
      note?: string;
      revision?: number;
      planning?: string;
    }
  >({
    mutationFn: ({ verb, note, revision, planning }) =>
      api.post(`/specifications/${props.id}/${verb}`, {
        ...(note ? { note } : {}),
        ...(revision !== undefined ? { revision } : {}),
        ...(planning ? { planning } : {}),
      }),
    onSuccess: (_, { verb }) => {
      toast.success(
        verb === 'approve'
          ? 'Approved: tasks created and decisions activated'
          : verb === 'rerun'
            ? 'Started a new run'
            : verb === 'reject'
              ? 'Rejected'
              : verb === 'check'
                ? 'The analyst is checking your version'
                : verb === 'continue'
                  ? 'Trying again'
                  : 'Cancelled',
      );
      setNoteFor(null);
      setNote('');
      void qc.invalidateQueries({ queryKey: ['spec', props.id] });
      void qc.invalidateQueries({ queryKey: ['specs'] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['knowledge'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const d = detail.data;
  if (!d) return null;
  const s = d.specification;
  const uncovered = d.decisions.filter((x) => x.status === 'uncovered');
  const blocking = (d.analysis?.findings ?? []).filter((f) => f.severity === 'blocking');

  return (
    <article aria-label={`${s.key} ${s.title}`} className="mx-auto grid max-w-5xl gap-6 p-6">
      <header className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="font-mono">{s.key}</span>
          <SpecState state={s.state} />
          <span>run {s.runNumber}</span>
          <span>· updated {ago(s.updatedAt)} ago</span>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">{s.title}</h2>
            {d.product && d.product.title !== s.title && (
              <p className="text-sm text-muted-foreground">Specified as “{d.product.title}”</p>
            )}
          </div>
          <div className="flex gap-2">
            {s.state === 'REVIEW_PENDING' && (
              <>
                <Button
                  size="sm"
                  onClick={() => setConfirm(s.revision)}
                  disabled={act.isPending || editing || d.issues.length > 0}
                >
                  <Check /> Approve
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditing(true)}
                  disabled={editing || !d.product || !d.design}
                >
                  <Pencil /> Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setNoteFor('reject')}
                  disabled={act.isPending || editing}
                >
                  <X /> Reject
                </Button>
              </>
            )}
            {['FAILED', 'REJECTED', 'CANCELLED'].includes(s.state) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setNoteFor('rerun')}
                disabled={act.isPending}
              >
                <RotateCcw /> Run again
              </Button>
            )}
            {(s.state === 'DRAFTING' || s.state === 'REVIEW_PENDING') && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => act.mutate({ verb: 'cancel' })}
                disabled={act.isPending}
              >
                Cancel specification
              </Button>
            )}
          </div>
        </div>
        <Pipeline spec={s} />
        <WaitingNote
          waiting={s.waiting}
          pending={act.isPending}
          onContinue={() => act.mutate({ verb: 'continue' })}
        />
        {s.outcome.reason && s.state !== 'REVIEW_PENDING' && s.state !== 'DRAFTING' && (
          <p
            className={cn(
              'rounded-md border px-3 py-2 text-sm',
              s.state === 'FAILED' && 'border-status-stopped/40 text-status-stopped',
            )}
          >
            {s.outcome.reason}
          </p>
        )}
        {s.state === 'REVIEW_PENDING' && blocking.length > 0 && (
          <p className="rounded-md border border-status-attention/50 px-3 py-2 text-sm">
            {blocking.length} blocking analysis finding{blocking.length === 1 ? '' : 's'} remain after the
            revision. Review them before approving.
          </p>
        )}
        {s.state === 'REVIEW_PENDING' && uncovered.length > 0 && (
          <p className="rounded-md border border-status-attention/50 px-3 py-2 text-sm">
            No requirement carries {uncovered.map((x) => x.id).join(', ')}. Read your decisions under
            Requirements before approving.
          </p>
        )}
        {s.edit && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
            <p>
              Edited by {s.edit.editedBy} {ago(s.edit.editedAt)} ago, {d.changes.length} change
              {d.changes.length === 1 ? '' : 's'}.{' '}
              <span className="text-muted-foreground">
                {s.check?.status === 'queued'
                  ? 'The analyst is checking this version.'
                  : s.check?.status === 'done'
                    ? `Checked by the analyst (${s.check.provider}).`
                    : s.check?.status === 'failed'
                      ? `The analyst’s check failed: ${s.check.reason}`
                      : 'The analysis is about the agents’ version.'}
              </span>
            </p>
            {s.state === 'REVIEW_PENDING' && (!s.check || s.check.status === 'failed') && (
              <Button
                size="sm"
                variant="outline"
                disabled={act.isPending || editing}
                onClick={() => act.mutate({ verb: 'check' })}
              >
                <ScanSearch /> Check with the analyst
              </Button>
            )}
          </div>
        )}
        {d.issues.length > 0 && (
          <ul className="rounded-md border border-status-stopped/40 px-3 py-2 text-sm text-status-stopped">
            {d.issues.map((i) => (
              <li key={i.message}>{i.message}</li>
            ))}
          </ul>
        )}
      </header>

      {editing && <SpecificationEditor detail={d} onClose={() => setEditing(false)} />}

      <Tabs defaultValue="requirements" className={editing ? 'hidden' : undefined}>
        <TabsList>
          <TabsTrigger value="requirements">
            Requirements{d.product ? ` (${d.product.requirements.length})` : ''}
          </TabsTrigger>
          <TabsTrigger value="analysis">
            Analysis{d.analysis ? ` (${d.analysis.findings.length})` : ''}
          </TabsTrigger>
          <TabsTrigger value="design">Design{d.design ? ` (${d.design.decisions.length})` : ''}</TabsTrigger>
          <TabsTrigger value="plan">Plan{d.design ? ` (${d.design.tasks.length})` : ''}</TabsTrigger>
          {s.edit && <TabsTrigger value="changes">Changes ({d.changes.length})</TabsTrigger>}
          {s.state === 'APPROVED' && <TabsTrigger value="trace">Traceability</TabsTrigger>}
          <TabsTrigger value="runs">Executions ({d.executions.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="requirements" className="grid gap-4 pt-2">
          <Quote label="Idea" text={s.idea} />
          {d.product ? (
            <>
              <Facts
                items={[
                  ['Problem', d.product.problem],
                  ['Vision', d.product.vision],
                  ['Users', d.product.targetUsers.join(', ')],
                ]}
              />
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-20">Id</TableHead>
                    <TableHead className="w-20">Priority</TableHead>
                    <TableHead>Requirement and acceptance criteria</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.product.requirements.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="align-top font-mono text-xs">{r.id}</TableCell>
                      <TableCell className="align-top">
                        <Badge
                          variant={r.priority === 'must' ? 'default' : 'outline'}
                          className="font-normal"
                        >
                          {r.priority}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <p>{r.statement}</p>
                        <ul className="mt-1 list-disc pl-4 text-xs text-muted-foreground">
                          {r.acceptanceCriteria.map((c) => (
                            <li key={c}>{c}</li>
                          ))}
                        </ul>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {d.decisions.length > 0 && <Decisions decisions={d.decisions} />}
              <Lists
                items={[
                  [
                    'Open questions',
                    d.product.openQuestions.filter((q) => !d.answers.some((a) => a.question === q)),
                  ],
                  ['Assumptions', d.product.assumptions],
                  ['Out of scope', d.product.outOfScope],
                  ['Success metrics', d.product.successMetrics],
                ]}
              />
            </>
          ) : (
            <Pending state={s.state} what="the product specification" />
          )}
        </TabsContent>

        <TabsContent value="analysis" className="grid gap-4 pt-2">
          {d.analysis ? (
            <>
              <p className="text-sm">
                <span className="font-medium">
                  {d.analysis.verdict === 'sound' ? 'Sound' : 'Needs revision'}.
                </span>{' '}
                {d.analysis.summary}
              </p>
              {d.analysis.findings.length === 0 && (
                <p className="text-sm text-muted-foreground">No findings.</p>
              )}
              {d.analysis.findings.map((f) => (
                <div key={f.id} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Badge
                      variant="outline"
                      className={cn(
                        'font-normal',
                        f.severity === 'blocking' && 'border-status-stopped/40 text-status-stopped',
                      )}
                    >
                      {f.severity}
                    </Badge>
                    <span>{f.kind}</span>
                    {f.requirementIds.length > 0 && (
                      <span className="font-mono">{f.requirementIds.join(', ')}</span>
                    )}
                  </div>
                  <p className="mt-2">{f.description}</p>
                  {f.suggestion && <p className="mt-1 text-muted-foreground">Suggestion: {f.suggestion}</p>}
                </div>
              ))}
              <Lists items={[['Edge cases', d.analysis.edgeCases]]} />
            </>
          ) : (
            <Pending state={s.state} what="the independent analysis" />
          )}
        </TabsContent>

        <TabsContent value="design" className="grid gap-4 pt-2">
          {d.design ? (
            <>
              <p className="text-sm">{d.design.summary}</p>
              <DesignReviewFindings detail={d} />
              <DesignDetails id={s.id} name={s.key} design={d.design} />
              {d.design.decisions.map((a) => (
                <div key={a.id} className="rounded-lg border bg-card p-4 text-sm shadow-xs">
                  <h3 className="font-medium">
                    <span className="mr-2 font-mono text-xs text-muted-foreground">{a.id}</span>
                    {a.title}
                  </h3>
                  <Facts
                    items={[
                      ['Context', a.context],
                      ['Decision', a.decision],
                      ['Consequences', a.consequences],
                      ...(a.alternatives.length
                        ? [['Alternatives', a.alternatives.join('; ')] as [string, string]]
                        : []),
                    ]}
                  />
                </div>
              ))}
              <Lists
                items={[
                  ['Components', d.design.components.map((c) => `${c.name}: ${c.responsibility}`)],
                  ['Risks', d.design.risks],
                ]}
              />
              {s.state === 'REVIEW_PENDING' && (
                <p className="text-xs text-muted-foreground">
                  On approval, these decisions become active project knowledge that agents receive as context.
                </p>
              )}
            </>
          ) : (
            <Pending state={s.state} what="the design" />
          )}
        </TabsContent>

        <TabsContent value="plan" className="grid gap-4 pt-2">
          <Backlog detail={d} />
          {d.design ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Task</TableHead>
                  <TableHead className="w-28">Implements</TableHead>
                  <TableHead className="w-32">After</TableHead>
                  <TableHead>Scope</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.design.tasks.map((t) => {
                  const createdId = s.outcome.taskRefs?.[t.ref];
                  const created = createdId ? d.tasks.find((x) => x.id === createdId) : undefined;
                  return (
                    <TableRow key={t.ref}>
                      <TableCell className="whitespace-normal">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs text-muted-foreground">{t.ref}</span>
                          {created ? (
                            <button
                              type="button"
                              className="text-left font-medium underline-offset-2 hover:underline"
                              onClick={() => props.onOpenTask(created.id)}
                            >
                              {created.key} {t.title}
                            </button>
                          ) : (
                            <span className="font-medium">{t.title}</span>
                          )}
                          {created && <StatusBadge state={created.state} />}
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t.role} · {t.kind}
                          {t.complexity && (
                            <span title={t.complexity.reason}>
                              {' '}
                              · {t.complexity.size}, {t.complexity.uncertainty} uncertainty
                            </span>
                          )}{' '}
                          · {t.objective}
                        </p>
                      </TableCell>
                      <TableCell className="align-top font-mono text-xs">
                        {t.requirementIds.join(', ')}
                      </TableCell>
                      <TableCell className="align-top font-mono text-xs">
                        {t.dependsOn.join(', ') || '—'}
                      </TableCell>
                      <TableCell className="align-top font-mono text-xs whitespace-normal">
                        {t.allowedPaths.join(' ')}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <Pending state={s.state} what="the task plan" />
          )}
        </TabsContent>

        <TabsContent value="changes" className="pt-2">
          <SpecificationChanges changes={d.changes} />
        </TabsContent>

        <TabsContent value="trace" className="grid gap-4 pt-2">
          <TraceView id={s.id} name={s.key} onOpenTask={props.onOpenTask} />
        </TabsContent>

        <TabsContent value="runs" className="pt-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Stage</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.executions.map((e) => {
                const stage =
                  Object.entries(s.stages).find(([, v]) => v?.executionId === e.id)?.[0] ??
                  (s.check?.executionId === e.id ? 'check of your edit' : undefined);
                return (
                  <TableRow key={e.id}>
                    <TableCell>
                      {stage ?? '—'} <span className="text-xs text-muted-foreground">run {e.runNumber}</span>
                    </TableCell>
                    <TableCell>{e.provider}</TableCell>
                    <TableCell>
                      {e.status}
                      {e.result?.error && (
                        <span className="block text-xs text-muted-foreground">{e.result.error.message}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {e.result?.usage.costUsd !== undefined ? usd(e.result.usage.costUsd) : '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TabsContent>
      </Tabs>

      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Approve {s.key}?</AlertDialogTitle>
            <AlertDialogDescription>
              This creates {d.design?.tasks.length ?? 0} task{d.design?.tasks.length === 1 ? '' : 's'}, traced
              to their requirements and scheduled like any other task, and activates{' '}
              {d.design?.decisions.length ?? 0} decision{d.design?.decisions.length === 1 ? '' : 's'} as
              project knowledge. Each task still needs its own merge approval.
              {confirm !== null && confirm !== s.revision && (
                <span className="mt-2 block text-status-stopped">
                  It changed since you opened this. Cancel and review the new version first.
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <div>
              <p className="font-medium">Planning of its tasks</p>
              <p className="text-xs text-muted-foreground">
                Auto plans only high-risk tasks. The policy can require more.
              </p>
            </div>
            <Choice
              label="Planning of its tasks"
              value={planning}
              options={PLANNING_MODES}
              onChange={setPlanning}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirm !== s.revision}
              onClick={() => confirm !== null && act.mutate({ verb: 'approve', revision: confirm, planning })}
            >
              Approve and create tasks
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={noteFor !== null} onOpenChange={(o) => !o && setNoteFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{noteFor === 'reject' ? `Reject ${s.key}` : `Run ${s.key} again`}</DialogTitle>
            <DialogDescription>
              {noteFor === 'reject'
                ? 'The reason is recorded in the audit trail.'
                : `Optional feedback is given to the product manager and the architect in the new run.${
                    s.edit ? ' The new run does not include your edits: mention what matters.' : ''
                  }`}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="spec-note">{noteFor === 'reject' ? 'Reason' : 'Feedback'}</Label>
            <Textarea id="spec-note" value={note} onChange={(e) => setNote(e.target.value)} rows={4} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNoteFor(null)}>
              Cancel
            </Button>
            <Button
              variant={noteFor === 'reject' ? 'destructive' : 'default'}
              disabled={act.isPending}
              onClick={() => noteFor && act.mutate({ verb: noteFor, note: note.trim() || undefined })}
            >
              {noteFor === 'reject' ? 'Reject' : 'Run again'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </article>
  );
}

function Pipeline({ spec }: { spec: Specification }) {
  const steps = PIPELINE.filter((p) => !p.optional || spec.stages[p.stage]);
  const next = steps.find((p) => !spec.stages[p.stage]);
  return (
    <ol aria-label="Pipeline" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      {steps.map((p) => {
        const done = !!spec.stages[p.stage];
        const running = spec.state === 'DRAFTING' && next?.stage === p.stage;
        return (
          <li
            key={p.stage}
            className={cn('flex items-center gap-1.5', done ? 'text-foreground' : 'text-muted-foreground')}
          >
            {done ? (
              <Check className="size-3.5 text-status-clear" aria-hidden="true" />
            ) : running ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CircleDashed className="size-3.5" aria-hidden="true" />
            )}
            {p.label}
            {done && <span className="text-muted-foreground">({spec.stages[p.stage]!.provider})</span>}
          </li>
        );
      })}
      <li
        className={cn('flex items-center gap-1.5', spec.state === 'APPROVED' ? '' : 'text-muted-foreground')}
      >
        {spec.state === 'APPROVED' ? (
          <Check className="size-3.5 text-status-clear" aria-hidden="true" />
        ) : (
          <CircleDashed className="size-3.5" aria-hidden="true" />
        )}
        Your approval
      </li>
    </ol>
  );
}

const COVERAGE = { covered: 'In', uncovered: 'In no requirement', unchecked: 'Not checked yet' } as const;

/** What people settled about the specification, and where the requirements say so. */
function Decisions({ decisions }: { decisions: SpecificationDetail['decisions'] }) {
  return (
    <div>
      <h3 className="text-xs font-medium text-muted-foreground">Decisions</h3>
      <ul aria-label="Decisions" className="mt-1 grid gap-2 text-sm">
        {decisions.map((x) => (
          <li key={x.id} className="flex gap-3">
            <span className="w-10 shrink-0 font-mono text-xs leading-5">{x.id}</span>
            <div className="min-w-0">
              {x.question && <p className="text-muted-foreground">{x.question}</p>}
              <p className="whitespace-pre-line">{x.text}</p>
              <p
                className={cn(
                  'text-xs text-muted-foreground',
                  x.status === 'uncovered' && 'text-status-attention',
                )}
                title={x.analystNote || undefined}
              >
                {COVERAGE[x.status]}
                {x.status === 'covered' && ` ${x.requirementIds.join(', ')}`} · {x.by}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Pending({ state, what }: { state: SpecificationState; what: string }) {
  return (
    <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
      {state === 'DRAFTING'
        ? `Agents are working on ${what}.`
        : `No ${what.replace(/^the /, '')} in this run.`}
    </p>
  );
}

function Quote({ label, text }: { label: string; text: string }) {
  return (
    <div className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <p className="rounded-md bg-muted/50 px-3 py-2 text-sm whitespace-pre-wrap">{text}</p>
    </div>
  );
}

function Facts({ items }: { items: Array<[string, string]> }) {
  return (
    <dl className="mt-2 grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Lists({ items }: { items: Array<[string, string[]]> }) {
  const shown = items.filter(([, xs]) => xs.length);
  if (!shown.length) return null;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {shown.map(([label, xs]) => (
        <div key={label}>
          <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
          <ul className="mt-1 list-disc pl-4 text-sm">
            {xs.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function NewSpecificationDialog(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId: string;
  onCreated: (s: Specification) => void;
}) {
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [idea, setIdea] = useState('');
  const [documents, setDocuments] = useState<PickedDocument[]>([]);
  const [issues, setIssues] = useState('');
  const [constraints, setConstraints] = useState('');
  const [designReview, setDesignReview] = useState('auto');
  const create = useMutation<Specification, ApiError>({
    mutationFn: () =>
      api.post('/specifications', {
        projectId: props.projectId,
        title,
        idea,
        designReview,
        documents,
        issues: lines(issues),
        intake: { constraints: lines(constraints) },
      }),
    onSuccess: (s) => {
      toast.success(`${s.key} started`);
      setTitle('');
      setIdea('');
      setDocuments([]);
      setIssues('');
      setConstraints('');
      props.onOpenChange(false);
      props.onCreated(s);
      void qc.invalidateQueries({ queryKey: ['specs', props.projectId] });
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New specification</DialogTitle>
          <DialogDescription>
            Describe the idea in plain words. Agents read the repository and propose requirements, decisions
            and tasks. Nothing is scheduled until you approve it.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="spec-title">Title</Label>
            <Input id="spec-title" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="spec-idea">Idea</Label>
            <Textarea
              id="spec-idea"
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              rows={5}
              placeholder="Who is it for, what problem does it solve, what must it do?"
              required={!documents.length && !issues.trim()}
            />
          </div>
          <DocumentPicker id="spec-documents" label="Documents" value={documents} onChange={setDocuments} />
          <Field
            id="spec-issues"
            label="GitHub issues"
            hint="One address per line. Read once, with your own login."
          >
            <Textarea
              id="spec-issues"
              rows={1}
              className="font-mono text-xs"
              placeholder="https://github.com/owner/repo/issues/1"
              value={issues}
              onChange={(e) => setIssues(e.target.value)}
            />
          </Field>
          <Field id="spec-constraints" label="Constraints" hint="What must be respected, one per line.">
            <Textarea
              id="spec-constraints"
              rows={2}
              value={constraints}
              onChange={(e) => setConstraints(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">
              Design review by a second provider
              <span className="block text-xs text-muted-foreground">Costs one or two more executions.</span>
            </p>
            <Choice
              label="Design review"
              className="w-44"
              value={designReview}
              options={[
                ['auto', 'For larger plans'],
                ['always', 'Always'],
                ['never', 'Never'],
              ]}
              onChange={setDesignReview}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                create.isPending || !title.trim() || !(idea.trim() || documents.length || issues.trim())
              }
            >
              Start
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
