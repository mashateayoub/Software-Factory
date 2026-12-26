import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Textarea } from '@/components/ui/textarea';
import { api, type ApiError } from '@/api';
import { ago, shortSha } from '@/format';
import type { Approval, Task } from '@/model';
import { RiskBadge } from './status';

export function Approvals(props: {
  approvals: Approval[];
  tasks: ReadonlyMap<string, Task>;
  onOpenTask: (id: string) => void;
}) {
  return (
    <section aria-label="Approvals" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-medium">Approvals</h2>
        {props.approvals.length > 0 && (
          <Badge className="h-5 min-w-5 justify-center bg-status-attention px-1.5 font-mono text-xs text-black">
            {props.approvals.length}
          </Badge>
        )}
      </div>
      {props.approvals.length === 0 ? (
        <p className="flex items-center gap-2 rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          <CheckCircle2 className="size-4" aria-hidden="true" /> Nothing waiting for approval.
        </p>
      ) : (
        props.approvals.map((a) => (
          <ApprovalItem
            key={a.id}
            approval={a}
            task={props.tasks.get(a.taskId)}
            onOpenTask={props.onOpenTask}
          />
        ))
      )}
    </section>
  );
}

function ApprovalItem(props: {
  approval: Approval;
  task: Task | undefined;
  onOpenTask: (id: string) => void;
}) {
  const a = props.approval;
  const t = props.task;
  const name = t ? `${t.key} ${t.title}` : a.boundRef;
  const qc = useQueryClient();
  const [merge, setMerge] = useState(true);
  const [reason, setReason] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const decide = useMutation<unknown, ApiError, 'approve' | 'reject'>({
    mutationFn: (verb) =>
      api.post(`/approvals/${a.id}/${verb}`, verb === 'approve' ? { merge, note: null } : { note: reason }),
    onSuccess: (_d, verb) => {
      toast.success(
        verb === 'approve'
          ? `${t?.key ?? 'Task'} approved${merge ? ', merge queued' : ''}`
          : `${t?.key ?? 'Task'} rejected`,
      );
      setRejectOpen(false);
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });
  const gates = a.evidence.gates ?? [];
  const review = a.evidence.review;
  const open = a.evidence.openCriteria ?? [];
  const warnings = gates.filter((g) => g.summary);
  const override = a.evidence.riskReasons?.find((r) => r.startsWith('explicit override: '));
  return (
    <article aria-label={`Approval for ${name}`} className="rounded-lg border bg-card p-4 shadow-xs">
      <button
        type="button"
        className="text-left hover:underline"
        aria-label={`Open ${name}`}
        onClick={() => props.onOpenTask(a.taskId)}
      >
        <span className="font-mono text-xs text-muted-foreground">{t?.key}</span>
        <span className="block text-sm font-medium">{t?.title ?? a.boundRef}</span>
      </button>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Commit</dt>
        <dd className="font-mono">{shortSha(a.boundSha)}</dd>
        <dt className="text-muted-foreground">Approver</dt>
        <dd>{a.requiredRole}</dd>
        <dt className="text-muted-foreground">Waiting</dt>
        <dd>{ago(a.createdAt)}</dd>
        {review && (
          <>
            <dt className="text-muted-foreground">Review</dt>
            <dd>{review.summary}</dd>
          </>
        )}
      </dl>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <RiskBadge risk={a.risk} />
        {override && (
          <Badge variant="outline" className="border-status-attention/60 font-normal">
            Risk set by hand: {override.replace('explicit override: ', '').replace('->', '→')}
          </Badge>
        )}
        {gates.map((g) => (
          <Badge key={g.gate} variant="outline" className="font-normal">
            Gate {g.gate}: {g.status.toLowerCase().replace('_', ' ')}
          </Badge>
        ))}
      </div>
      {open.length > 0 && (
        <div className="mt-3 border-l-2 border-status-attention pl-2 text-xs">
          <p className="font-medium">Check yourself: no gate and no review did</p>
          <ul className="mt-1 list-disc pl-4">
            {open.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <ul aria-label="Warnings" className="mt-3 grid gap-2 text-xs">
          {warnings.map((g, i) => (
            <li
              key={i}
              className="max-h-32 overflow-y-auto border-l-2 border-status-attention pl-2 break-words"
            >
              {g.summary}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex gap-2">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button size="sm" className="flex-1" disabled={decide.isPending}>
              Approve
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Approve {t?.key ?? 'this task'}?</AlertDialogTitle>
              <AlertDialogDescription>
                {t?.title} at commit <span className="font-mono">{shortSha(a.boundSha)}</span> on{' '}
                <span className="font-mono">{a.boundRef}</span>. Approval is recorded in the audit trail and
                binds to this exact commit.
                {review && ` Independent review: ${review.summary}.`}
                {open.length > 0 && ` You confirm that you checked: ${open.join('; ')}.`}
                {warnings.length > 0 &&
                  ` ${warnings.length} gate warning${warnings.length === 1 ? '' : 's'} to consider, shown on the approval card.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="flex items-center gap-2">
              <Checkbox id={`merge-${a.id}`} checked={merge} onCheckedChange={(v) => setMerge(v === true)} />
              <Label htmlFor={`merge-${a.id}`} className="font-normal">
                Merge after approval
              </Label>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => decide.mutate('approve')}>
                {merge ? 'Approve and merge' : 'Approve'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline" disabled={decide.isPending}>
              Reject
            </Button>
          </DialogTrigger>
          <DialogContent>
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (reason.trim()) decide.mutate('reject');
              }}
            >
              <DialogHeader>
                <DialogTitle>Reject {t?.key ?? 'this task'}</DialogTitle>
                <DialogDescription>
                  The task is blocked until someone retries it. The reason is recorded in the audit trail.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-2">
                <Label htmlFor={`reason-${a.id}`}>Reason</Label>
                <Textarea
                  id={`reason-${a.id}`}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  required
                />
              </div>
              <DialogFooter>
                <Button type="submit" variant="destructive" disabled={!reason.trim() || decide.isPending}>
                  Reject
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </article>
  );
}
