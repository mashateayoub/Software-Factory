import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { stateLabel, toneOf, type Tone } from '@/line';
import { waitingText } from '@/format';
import type { TaskState, Waiting } from '@/model';

const DOT: Record<Tone, string> = {
  live: 'bg-status-live animate-pulse',
  attention: 'bg-status-attention',
  clear: 'bg-status-clear',
  stopped: 'bg-status-stopped',
  idle: 'bg-status-idle',
};

export function StatusDot({ state, className }: { state: TaskState; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block size-2 shrink-0 rounded-full', DOT[toneOf(state)], className)}
    />
  );
}

/** Task state as a quiet outline badge with a coloured dot. */
export function StatusBadge({ state }: { state: TaskState }) {
  return (
    <Badge variant="outline" className="gap-1.5 font-normal">
      <StatusDot state={state} />
      {stateLabel(state)}
    </Badge>
  );
}

/** What work waits for, why, and a way to try before the time the provider gave. */
export function WaitingNote(props: { waiting: Waiting | null; onContinue: () => void; pending: boolean }) {
  const text = waitingText(props.waiting);
  if (!text) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p>{text}. It continues by itself.</p>
        <p className="text-xs break-words text-muted-foreground">{props.waiting?.reason}</p>
      </div>
      <Button size="sm" variant="outline" onClick={props.onContinue} disabled={props.pending}>
        Try now
      </Button>
    </div>
  );
}

export function RiskBadge({ risk }: { risk: string }) {
  if (risk !== 'high' && risk !== 'critical') return null;
  return (
    <Badge variant="outline" className="border-status-stopped/40 font-normal text-status-stopped">
      {risk === 'critical' ? 'Critical' : 'High'} risk
    </Badge>
  );
}
