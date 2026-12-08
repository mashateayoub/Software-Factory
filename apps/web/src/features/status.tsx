import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { stateLabel, toneOf, type Tone } from '@/line';
import type { TaskState } from '@/model';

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

export function RiskBadge({ risk }: { risk: string }) {
  if (risk !== 'high' && risk !== 'critical') return null;
  return (
    <Badge variant="outline" className="border-status-stopped/40 font-normal text-status-stopped">
      {risk === 'critical' ? 'Critical' : 'High'} risk
    </Badge>
  );
}
