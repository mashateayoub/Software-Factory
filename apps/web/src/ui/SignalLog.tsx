import { clock, describeEvent } from '../format';
import type { FactoryEvent, Task } from '../model';

/** The running log of the line, newest first, like a signal box's train register. */
export function SignalLog(props: {
  events: FactoryEvent[];
  tasks: ReadonlyMap<string, Task>;
  onOpenTask: (id: string) => void;
}) {
  return (
    <section className="log" aria-label="Signal log">
      <h2 className="log__title">Register</h2>
      <ol className="log__list" aria-live="polite" aria-relevant="additions">
        {props.events.slice(0, 80).map((e) => (
          <li key={e.id} className={`log__row log__row--${e.type.split('.')[0]}`}>
            <time dateTime={e.at}>{clock(e.at)}</time>
            <span className="log__actor">{e.actor}</span>
            {e.taskId ? (
              <button type="button" className="log__text" onClick={() => props.onOpenTask(e.taskId!)}>
                {describeEvent(e, props.tasks)}
              </button>
            ) : (
              <span className="log__text">{describeEvent(e, props.tasks)}</span>
            )}
          </li>
        ))}
        {!props.events.length && <li className="log__row log__row--empty">No movements yet.</li>}
      </ol>
    </section>
  );
}
