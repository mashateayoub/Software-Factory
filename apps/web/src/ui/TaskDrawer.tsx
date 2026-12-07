import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '../api';
import { clock, describeEvent, shortSha, tokens, usd } from '../format';
import { humanState, toneOf } from '../line';
import type { FactoryEvent, Task, TaskDetail, TaskDiff } from '../model';
import { DiffView } from './DiffView';

const RETRYABLE = new Set([
  'FAILED',
  'BLOCKED',
  'TIMED_OUT',
  'BUDGET_EXHAUSTED',
  'POLICY_VIOLATION',
  'PAUSED',
  'MERGE_CONFLICT',
]);
type Tab = 'timeline' | 'diff' | 'executions' | 'review';

export function TaskDrawer(props: {
  taskId: string;
  tasks: ReadonlyMap<string, Task>;
  liveEvents: FactoryEvent[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('timeline');
  const panel = useRef<HTMLElement>(null);
  const detail = useQuery({
    queryKey: ['task', props.taskId],
    queryFn: () => api.get<TaskDetail>(`/tasks/${props.taskId}`),
  });
  const diff = useQuery({
    queryKey: ['diff', props.taskId],
    queryFn: () => api.get<TaskDiff>(`/tasks/${props.taskId}/diff`),
    enabled: tab === 'diff',
  });
  const act = useMutation<unknown, ApiError, string>({
    mutationFn: (verb) =>
      api.post(`/tasks/${props.taskId}/${verb}`, verb === 'retry' ? { note: 'retry from dashboard' } : {}),
    onSuccess: () => void qc.invalidateQueries(),
  });

  useEffect(() => {
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.taskId, props.onClose]);

  const d = detail.data;
  const t = d?.task;
  const agentLines = props.liveEvents
    .filter((e) => e.taskId === props.taskId && e.type === 'agent.event')
    .slice(0, 12);
  return (
    <section
      ref={panel}
      tabIndex={-1}
      className="drawer"
      role="dialog"
      aria-modal="false"
      aria-label={t ? `${t.key} ${t.title}` : 'Task'}
    >
      <button type="button" className="drawer__close" onClick={props.onClose} aria-label="Close task">
        ×
      </button>
      {!t ? (
        <p className="muted">{detail.error ? (detail.error as Error).message : 'Loading…'}</p>
      ) : (
        <>
          <header className={`drawer__head tone--${toneOf(t.state)}`}>
            <p className="drawer__key">{t.key}</p>
            <h2 className="drawer__title">{t.title}</h2>
            <p className="drawer__state">
              <span className="lamp" aria-hidden="true" /> {humanState(t.state)}
              {d.running && <span className="drawer__running"> · agent working</span>}
            </p>
            <p className="drawer__objective">{t.objective}</p>
            <dl className="facts">
              <div>
                <dt>risk</dt>
                <dd className={`risk risk--${t.risk}`}>{t.risk}</dd>
              </div>
              <div>
                <dt>crew</dt>
                <dd>
                  {t.implementerProvider ?? '—'} → {t.reviewerProvider ?? '—'}
                </dd>
              </div>
              <div>
                <dt>run</dt>
                <dd>
                  {t.runNumber} · {t.reviewCycles} repair{t.reviewCycles === 1 ? '' : 's'}
                </dd>
              </div>
              <div>
                <dt>branch</dt>
                <dd className="mono">{t.branch ?? '—'}</dd>
              </div>
              <div>
                <dt>scope</dt>
                <dd className="mono">{t.allowedPaths.join('  ')}</dd>
              </div>
              {t.pullRequestUrl && (
                <div>
                  <dt>pull request</dt>
                  <dd>
                    <a href={t.pullRequestUrl} target="_blank" rel="noreferrer">
                      {t.pullRequestUrl.replace(/^https?:\/\//, '')}
                    </a>
                  </dd>
                </div>
              )}
            </dl>
            <div className="drawer__actions">
              {t.state === 'READY' && (
                <button className="button" onClick={() => act.mutate('run')} disabled={act.isPending}>
                  Run
                </button>
              )}
              {toneOf(t.state) === 'live' && t.state !== 'MERGING' && (
                <button
                  className="button button--stop"
                  onClick={() => act.mutate('cancel')}
                  disabled={act.isPending}
                >
                  Cancel
                </button>
              )}
              {RETRYABLE.has(t.state) && (
                <button className="button" onClick={() => act.mutate('retry')} disabled={act.isPending}>
                  Retry (new run)
                </button>
              )}
              {(t.state === 'APPROVED' || t.state === 'MERGING') && (
                <button className="button" onClick={() => act.mutate('merge')} disabled={act.isPending}>
                  {t.state === 'MERGING' ? 'Check merge' : 'Merge'}
                </button>
              )}
              {t.state === 'APPROVAL_PENDING' && <p className="muted">Decide in the Interlocking panel.</p>}
            </div>
            {act.error && (
              <p className="error" role="alert">
                {act.error.message}
              </p>
            )}
          </header>

          {agentLines.length > 0 && (
            <ol className="wire" aria-label="Live agent activity">
              {agentLines.map((e) => (
                <li key={e.id} className="mono">
                  {describeEvent(e, props.tasks)}
                </li>
              ))}
            </ol>
          )}

          <nav className="tabs" role="tablist" aria-label="Task views">
            {(['timeline', 'diff', 'executions', 'review'] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                className="tabs__tab"
                onClick={() => setTab(k)}
              >
                {k}
              </button>
            ))}
          </nav>

          <div className="drawer__body" role="tabpanel">
            {tab === 'timeline' && (
              <ol className="timeline">
                {[...d.audit].reverse().map((e) => (
                  <li key={e.id} className={`timeline__item timeline__item--${e.type.split('.')[0]}`}>
                    <time className="mono" dateTime={e.at}>
                      {clock(e.at)}
                    </time>
                    <span>{describeEvent(e, props.tasks)}</span>
                    <span className="timeline__actor">{e.actor}</span>
                  </li>
                ))}
              </ol>
            )}
            {tab === 'diff' &&
              (diff.data ? (
                <DiffView diff={diff.data} />
              ) : (
                <p className="muted">{diff.error ? (diff.error as Error).message : 'Loading diff…'}</p>
              ))}
            {tab === 'executions' && (
              <table className="grid">
                <thead>
                  <tr>
                    <th>mode</th>
                    <th>provider</th>
                    <th>cycle</th>
                    <th>status</th>
                    <th>usage</th>
                    <th>started</th>
                  </tr>
                </thead>
                <tbody>
                  {d.executions.map((x) => {
                    const u = x.result?.usage;
                    const used =
                      u?.costUsd !== undefined && u.costUsd > 0
                        ? usd(u.costUsd)
                        : u?.inputTokens
                          ? `${tokens((u.inputTokens ?? 0) + (u.outputTokens ?? 0))} tok`
                          : '—';
                    return (
                      <tr key={x.id} className={`status--${x.status}`}>
                        <td>{x.mode}</td>
                        <td>
                          {x.provider} <span className="muted">{x.providerVersion}</span>
                        </td>
                        <td>
                          {x.runNumber}.{x.cycle}
                        </td>
                        <td>{x.status}</td>
                        <td className="mono">{used}</td>
                        <td className="mono">{clock(x.startedAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {tab === 'review' && (
              <div className="reviews">
                {d.gates.length > 0 && (
                  <ul className="chips" aria-label="Quality gates">
                    {d.gates.map((g) => (
                      <li
                        key={g.id}
                        className={`chip chip--${g.result.status.toLowerCase()}`}
                        title={g.result.summary}
                      >
                        r{g.runNumber}.c{g.cycle} {g.result.gate}{' '}
                        {g.result.status.toLowerCase().replace('_', ' ')}
                      </li>
                    ))}
                  </ul>
                )}
                {!d.reviews.length && <p className="muted">No independent review yet.</p>}
                {d.reviews.map((r) => (
                  <article key={r.id} className="review">
                    <h3>
                      Cycle {r.cycle} · {r.provider} ·{' '}
                      <span className={`verdict verdict--${r.review.verdict}`}>
                        {r.review.verdict.replace('_', ' ')}
                      </span>
                    </h3>
                    {r.review.findings.map((f) => (
                      <div key={f.id} className={`finding finding--${f.severity}`}>
                        <p className="finding__head">
                          <span className="finding__sev">{f.severity}</span> {f.category}{' '}
                          {f.file && (
                            <span className="mono">
                              {f.file}
                              {f.lineStart ? `:${f.lineStart}` : ''}
                            </span>
                          )}
                        </p>
                        <p>{f.description}</p>
                        {f.recommendation && <p className="muted">→ {f.recommendation}</p>}
                      </div>
                    ))}
                    {!r.review.findings.length && <p className="muted">No findings.</p>}
                  </article>
                ))}
                {d.approvals.map((a) => (
                  <p key={a.id} className="muted">
                    Approval {a.status}
                    {a.decidedBy ? ` by ${a.decidedBy}` : ''} at {shortSha(a.boundSha)}
                  </p>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
