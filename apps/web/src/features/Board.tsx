import { Bot } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { groupByStation } from '@/line';
import type { Task } from '@/model';
import { RiskBadge, StatusBadge } from './status';
import { waitingText } from '@/format';

export function Board(props: { tasks: Task[]; selected: string | null; onSelect: (id: string) => void }) {
  const groups = groupByStation(props.tasks);
  return (
    <div className="flex h-full gap-3 overflow-x-auto p-4">
      {groups.map(({ station, tasks }) => (
        <section key={station.id} aria-label={station.name} className="flex min-w-[190px] flex-1 flex-col">
          <header className="mb-3 flex items-center gap-2 px-1">
            <h2 className="text-sm font-medium">{station.name}</h2>
            <Badge
              variant="secondary"
              className="h-5 min-w-5 justify-center px-1.5 font-mono text-xs tabular-nums"
            >
              {tasks.length}
            </Badge>
          </header>
          <ol className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-lg bg-muted/40 p-2">
            {tasks.map((t) => (
              <li key={t.id}>
                <TaskCard task={t} selected={props.selected === t.id} onSelect={props.onSelect} />
              </li>
            ))}
            {!tasks.length && (
              <li className="px-2 py-6 text-center text-xs text-muted-foreground">{station.hint}</li>
            )}
          </ol>
        </section>
      ))}
    </div>
  );
}

function TaskCard(props: { task: Task; selected: boolean; onSelect: (id: string) => void }) {
  const t = props.task;
  return (
    <button
      type="button"
      onClick={() => props.onSelect(t.id)}
      aria-label={`${t.key} ${t.title}`}
      className={cn(
        'w-full rounded-md border bg-card p-3 text-left shadow-xs transition-colors hover:border-foreground/20 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        props.selected && 'border-foreground/30 ring-1 ring-foreground/10',
      )}
    >
      <p className="font-mono text-xs text-muted-foreground">{t.key}</p>
      <p className="mt-0.5 text-sm leading-snug font-medium">{t.title}</p>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <StatusBadge state={t.state} />
        <RiskBadge risk={t.risk} />
        {t.reviewCycles > 0 && (
          <Badge variant="outline" className="font-normal">
            {t.reviewCycles} repair{t.reviewCycles > 1 ? 's' : ''}
          </Badge>
        )}
      </div>
      {waitingText(t.waiting) && <p className="mt-2 text-xs">{waitingText(t.waiting)}</p>}
      {t.implementerProvider && (
        <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
          <Bot className="size-3.5" aria-hidden="true" />
          {t.implementerProvider} → {t.reviewerProvider ?? '—'}
        </p>
      )}
    </button>
  );
}
