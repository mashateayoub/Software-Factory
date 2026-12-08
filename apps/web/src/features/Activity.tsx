import { clock, describeEvent } from '@/format';
import type { FactoryEvent, Task } from '@/model';

export function Activity(props: {
  events: FactoryEvent[];
  tasks: ReadonlyMap<string, Task>;
  onOpenTask: (id: string) => void;
}) {
  return (
    <section aria-label="Activity" className="flex min-h-0 flex-col gap-3">
      <h2 className="text-sm font-medium">Activity</h2>
      <ol className="flex flex-col" aria-live="polite" aria-relevant="additions">
        {props.events.slice(0, 60).map((e) => (
          <li key={e.id} className="flex gap-3 border-b py-2 text-xs last:border-b-0">
            <time className="shrink-0 font-mono text-muted-foreground tabular-nums" dateTime={e.at}>
              {clock(e.at)}
            </time>
            <button
              type="button"
              disabled={!e.taskId}
              onClick={() => e.taskId && props.onOpenTask(e.taskId)}
              className="min-w-0 text-left break-words hover:underline disabled:no-underline"
            >
              {describeEvent(e, props.tasks)}
              <span className="block text-muted-foreground">{e.actor}</span>
            </button>
          </li>
        ))}
        {!props.events.length && <li className="text-xs text-muted-foreground">No activity yet.</li>}
      </ol>
    </section>
  );
}
