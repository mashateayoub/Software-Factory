import { groupByStation, humanState, toneOf } from '../line';
import type { Task } from '../model';

/** The workflow as a railway line: stations on a track, tasks as tokens, a siding for stopped work. */
export function LineBoard(props: { tasks: Task[]; selected: string | null; onSelect: (id: string) => void }) {
  const groups = groupByStation(props.tasks);
  return (
    <section className="line" aria-label="Workflow line">
      {groups.map(({ station, tasks }, i) => {
        const live = tasks.some((t) => toneOf(t.state) === 'live');
        const attention = tasks.some((t) => toneOf(t.state) === 'attention');
        const siding = station.id === 'siding';
        return (
          <div
            key={station.id}
            className={`station${siding ? ' station--siding' : ''}`}
            style={{ '--i': i } as React.CSSProperties}
          >
            <header className="station__head">
              <div className="track" aria-hidden="true">
                <span className="track__rail" />
                <span
                  className={`track__node${live ? ' is-live' : attention ? ' is-attention' : tasks.length ? ' is-occupied' : ''}`}
                />
              </div>
              <h2 className="station__name">
                {station.name}
                <span className="station__count">{tasks.length}</span>
              </h2>
              <p className="station__hint">{station.hint}</p>
            </header>
            <ol className="station__tokens">
              {tasks.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    className={`token token--${toneOf(t.state)}${props.selected === t.id ? ' is-selected' : ''}`}
                    onClick={() => props.onSelect(t.id)}
                    aria-label={`${t.key} ${t.title}, ${humanState(t.state)}`}
                  >
                    <span className="token__lamp" aria-hidden="true" />
                    <span className="token__key">{t.key}</span>
                    <span className="token__title">{t.title}</span>
                    <span className="token__meta">
                      {humanState(t.state)}
                      {t.risk !== 'low' && t.risk !== 'medium' ? ` · ${t.risk} risk` : ''}
                      {t.reviewCycles ? ` · ${t.reviewCycles} repair${t.reviewCycles > 1 ? 's' : ''}` : ''}
                    </span>
                    {t.implementerProvider && (
                      <span className="token__crew">
                        {t.implementerProvider} <i>→</i> {t.reviewerProvider ?? '?'}
                      </span>
                    )}
                  </button>
                </li>
              ))}
              {!tasks.length && <li className="station__empty">—</li>}
            </ol>
          </div>
        );
      })}
    </section>
  );
}
