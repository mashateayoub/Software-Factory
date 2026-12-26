import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type ApiError } from '../api';
import type { AcceptedFinding, GateFinding } from '../model';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const day = (inDays: number) => new Date(Date.now() + inDays * 86_400_000).toISOString().slice(0, 10);

function useAccepted(projectId: string) {
  return useQuery<AcceptedFinding[], ApiError>({
    queryKey: ['accepted-findings', projectId],
    queryFn: () => api.get(`/projects/${projectId}/accepted-findings`),
  });
}

const Severity = ({ of }: { of: GateFinding['severity'] }) => (
  <Badge variant={of === 'critical' || of === 'high' ? 'destructive' : 'secondary'}>{of}</Badge>
);

/** The findings that stopped a task or a release, each to be accepted by a person until a date. */
export function OpenFindings(props: {
  projectId: string;
  source: { taskId: string } | { releaseId: string };
  findings: GateFinding[];
  /** What to do once it is accepted. */
  next: string;
}) {
  const qc = useQueryClient();
  const accepted = useAccepted(props.projectId);
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState(day(90));
  const accept = useMutation<AcceptedFinding, ApiError, string>({
    mutationFn: (fingerprint) =>
      api.post(`/projects/${props.projectId}/accepted-findings`, {
        ...props.source,
        fingerprint,
        reason,
        until,
      }),
    onSuccess: () => {
      toast.success(`Accepted. ${props.next}`);
      setOpen(null);
      setReason('');
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });
  if (!props.findings.length) return null;
  const decision = (f: GateFinding) =>
    accepted.data?.find((a) => a.fingerprint === f.fingerprint && a.accepted.until >= day(0));
  return (
    <section
      aria-label="Scanner findings"
      className="grid gap-3 rounded-md border border-status-attention/50 p-4"
    >
      <div>
        <h3 className="text-sm font-medium">Findings of the security scans</h3>
        <p className="text-xs text-muted-foreground">
          If one cannot be fixed, you can accept it until a date. It stays visible in every approval and
          release, and everything else still blocks.
        </p>
      </div>
      <ul className="grid max-h-96 gap-3 overflow-y-auto">
        {props.findings.map((f) => {
          const d = decision(f);
          return (
            <li key={f.fingerprint} className="grid gap-2 border-l-2 pl-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Severity of={f.severity} />
                <span className="font-mono text-xs">{f.id}</span>
                {!d && open !== f.fingerprint && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="ml-auto"
                    aria-label={`Accept ${f.id} in ${f.subject}`}
                    onClick={() => setOpen(f.fingerprint)}
                  >
                    Accept…
                  </Button>
                )}
              </div>
              <p className="break-words text-muted-foreground">{f.detail}</p>
              {d && (
                <p className="text-xs">
                  Accepted by {d.accepted.by} until {d.accepted.until}: {d.accepted.reason}. {props.next}
                </p>
              )}
              {!d && open === f.fingerprint && (
                <form
                  className="flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    accept.mutate(f.fingerprint);
                  }}
                >
                  <Input
                    aria-label="Why this is acceptable"
                    placeholder="Why this is acceptable"
                    required
                    minLength={10}
                    className="h-8 min-w-48 flex-1 text-sm"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <Input
                    type="date"
                    aria-label="Last day"
                    required
                    min={day(0)}
                    max={day(364)}
                    className="h-8 w-40 text-sm"
                    value={until}
                    onChange={(e) => setUntil(e.target.value)}
                  />
                  <Button type="submit" size="sm" disabled={accept.isPending}>
                    Accept
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(null)}>
                    Cancel
                  </Button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Everything a person accepted in a project. */
export function AcceptedFindings({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const accepted = useAccepted(projectId);
  const withdraw = useMutation<unknown, ApiError, string>({
    mutationFn: (id) => api.delete(`/projects/${projectId}/accepted-findings/${id}`),
    onSuccess: () => {
      toast.success('It counts again from the next run.');
      void qc.invalidateQueries({ queryKey: ['accepted-findings', projectId] });
    },
    onError: (e) => toast.error(e.message),
  });
  if (!accepted.data?.length) return null;
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-medium">Accepted findings</h3>
      <ul aria-label="Accepted findings" className="grid max-h-60 gap-2 overflow-y-auto">
        {accepted.data.map((f) => (
          <li key={f.accepted.id} className="grid gap-1 rounded-md border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Severity of={f.severity} />
              <span className="font-mono text-xs">{f.id}</span>
              <span className="text-xs text-muted-foreground">
                {f.accepted.until < day(0) ? 'ended on' : 'until'} {f.accepted.until}, by {f.accepted.by}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                disabled={withdraw.isPending}
                aria-label={`Withdraw ${f.id} in ${f.subject}`}
                onClick={() => withdraw.mutate(f.accepted.id)}
              >
                Withdraw
              </Button>
            </div>
            <p>{f.accepted.reason}</p>
            <p className="text-xs break-words text-muted-foreground">{f.detail}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
