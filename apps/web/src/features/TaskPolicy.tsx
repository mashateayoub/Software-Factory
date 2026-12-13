import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api, type ApiError } from '@/api';
import { ago } from '@/format';
import type { Task } from '@/model';

const EARLY = new Set(['READY', 'BLOCKED', 'PLANNED', 'SPECIFIED']);

/** Decisions only a person can make about a task: its operational plan, and tests it weakened. */
export function TaskPolicy({ task }: { task: Task }) {
  return (
    <>
      {(task.risk === 'critical' || task.operationalPlan) && (
        <OperationalPlanCard key={task.id} task={task} />
      )}
      {task.weakenedTests.length > 0 && <WeakenedTests task={task} />}
    </>
  );
}

function useAct(path: string, method: 'post' | 'put', done: string) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, object>({
    mutationFn: (body) => api[method](path, body),
    onSuccess: () => {
      toast.success(done);
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });
}

function OperationalPlanCard({ task }: { task: Task }) {
  const plan = task.operationalPlan;
  const [editing, setEditing] = useState(!plan);
  const [f, setF] = useState({
    steps: plan?.steps ?? '',
    rollback: plan?.rollback ?? '',
    verification: plan?.verification ?? '',
  });
  const attach = useAct(`/tasks/${task.id}/operational-plan`, 'put', 'Plan saved. It needs your approval.');
  const approve = useAct(`/tasks/${task.id}/operational-plan/approve`, 'post', 'Plan approved');
  const early = EARLY.has(task.state);
  const FIELDS = [
    ['steps', 'Steps'],
    ['verification', 'How it is verified'],
    ['rollback', 'How it is undone'],
  ] as const;
  return (
    <section aria-label="Operational plan" className="grid gap-3 rounded-md border p-4">
      <div>
        <h3 className="text-sm font-medium">Operational plan</h3>
        <p className="text-xs text-muted-foreground">
          {plan?.approvedAt
            ? `Approved by ${plan.approvedBy} ${ago(plan.approvedAt)} ago.`
            : 'Critical work starts only after a person approved this plan.'}
        </p>
      </div>
      {editing && early ? (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            attach.mutate(f, { onSuccess: () => setEditing(false) });
          }}
        >
          {FIELDS.map(([k, label]) => (
            <div key={k} className="grid gap-1.5">
              <Label htmlFor={`plan-${k}`}>{label}</Label>
              <Textarea
                id={`plan-${k}`}
                required
                rows={2}
                value={f[k]}
                onChange={(e) => setF((s) => ({ ...s, [k]: e.target.value }))}
              />
            </div>
          ))}
          <Button type="submit" size="sm" className="justify-self-start" disabled={attach.isPending}>
            Save plan
          </Button>
        </form>
      ) : (
        plan && (
          <>
            <dl className="grid gap-2 text-sm">
              {FIELDS.map(([k, label]) => (
                <div key={k}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="whitespace-pre-wrap">{plan[k]}</dd>
                </div>
              ))}
            </dl>
            {early && (
              <div className="flex gap-2">
                {!plan.approvedAt && (
                  <Button
                    size="sm"
                    disabled={approve.isPending}
                    onClick={() => approve.mutate({ plan: plan.id })}
                  >
                    Approve plan
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                  Change plan
                </Button>
              </div>
            )}
          </>
        )
      )}
    </section>
  );
}

const KIND: Record<string, string> = {
  removed: 'removed',
  skipped: 'now skipped',
  'fewer-assertions': 'checks less than before',
};

function WeakenedTests({ task }: { task: Task }) {
  const [reason, setReason] = useState('');
  const accept = useAct(`/tasks/${task.id}/accept-tests`, 'post', 'Accepted. Retry the task to continue.');
  return (
    <section
      aria-label="Weakened tests"
      className="grid gap-3 rounded-md border border-status-attention/50 p-4"
    >
      <div>
        <h3 className="text-sm font-medium">This change weakens existing tests</h3>
        <p className="text-xs text-muted-foreground">
          Accept only if the behaviour is meant to change. Otherwise retry, and the agent has to restore them.
        </p>
      </div>
      <ul className="grid gap-1 text-sm">
        {task.weakenedTests.map((id) => {
          const [, kind, file, name] =
            /^([^:]+):([^:]+):([\s\S]*?)(?:#[0-9a-f]{12}(?:-\d+)?)?$/.exec(id) ?? [];
          return (
            <li key={id}>
              “{name}” <span className="text-muted-foreground">{KIND[kind!] ?? kind}</span>{' '}
              <span className="font-mono text-xs text-muted-foreground">{file}</span>
            </li>
          );
        })}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          accept.mutate({ tests: task.weakenedTests, reason });
        }}
      >
        <Input
          aria-label="Why this is right"
          placeholder="Why this is right"
          required
          className="h-8 text-sm"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={accept.isPending}>
          Accept
        </Button>
      </form>
    </section>
  );
}
