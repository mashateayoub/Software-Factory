import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '../api';
import { ago, shortSha } from '../format';
import type { Approval, Task } from '../model';
import { HoldLever } from './HoldLever';

/** Pending human decisions. Approving is a held lever; rejecting needs a written reason. */
export function Interlocking(props: {
  approvals: Approval[];
  tasks: ReadonlyMap<string, Task>;
  onOpenTask: (id: string) => void;
}) {
  return (
    <aside className="interlock" aria-labelledby="interlock-title">
      <h2 id="interlock-title" className="panel-title">
        Interlocking <span className="panel-title__count">{props.approvals.length}</span>
      </h2>
      <p className="panel-sub">Merges wait here for a human. Hold the lever to approve.</p>
      {props.approvals.length === 0 && (
        <p className="interlock__clear">All signals clear. Nothing awaits a decision.</p>
      )}
      <ul className="interlock__list">
        {props.approvals.map((a) => (
          <ApprovalCard
            key={a.id}
            approval={a}
            task={props.tasks.get(a.taskId)}
            onOpenTask={props.onOpenTask}
          />
        ))}
      </ul>
    </aside>
  );
}

function ApprovalCard(props: {
  approval: Approval;
  task: Task | undefined;
  onOpenTask: (id: string) => void;
}) {
  const a = props.approval;
  const qc = useQueryClient();
  const [merge, setMerge] = useState(true);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const decide = useMutation<unknown, ApiError, 'approve' | 'reject'>({
    mutationFn: (verb) =>
      api.post(`/approvals/${a.id}/${verb}`, verb === 'approve' ? { merge, note: note || null } : { note }),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const gates = a.evidence.gates ?? [];
  return (
    <li className={`approval approval--${a.risk}`}>
      <button type="button" className="approval__task" onClick={() => props.onOpenTask(a.taskId)}>
        <span className="approval__key">{props.task?.key ?? 'task'}</span>
        <span className="approval__title">{props.task?.title ?? a.boundRef}</span>
      </button>
      <dl className="approval__facts">
        <div>
          <dt>risk</dt>
          <dd className={`risk risk--${a.risk}`}>{a.risk}</dd>
        </div>
        <div>
          <dt>commit</dt>
          <dd className="mono">{shortSha(a.boundSha)}</dd>
        </div>
        <div>
          <dt>role</dt>
          <dd>{a.requiredRole}</dd>
        </div>
        <div>
          <dt>waiting</dt>
          <dd>{ago(a.createdAt)}</dd>
        </div>
      </dl>
      {gates.length > 0 && (
        <ul className="chips" aria-label="Quality gates">
          {gates.map((g) => (
            <li key={g.gate} className={`chip chip--${g.status.toLowerCase()}`}>
              {g.gate} {g.status.replace('_', ' ').toLowerCase()}
            </li>
          ))}
        </ul>
      )}
      {!rejecting ? (
        <div className="approval__actions">
          <HoldLever
            label={merge ? 'Approve & merge' : 'Approve'}
            onConfirm={() => decide.mutate('approve')}
            disabled={decide.isPending}
          />
          <label className="toggle">
            <input type="checkbox" checked={merge} onChange={(e) => setMerge(e.target.checked)} /> merge after
            approval
          </label>
          <button type="button" className="link-button" onClick={() => setRejecting(true)}>
            Reject…
          </button>
        </div>
      ) : (
        <form
          className="approval__reject"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim()) decide.mutate('reject');
          }}
        >
          <label>
            Reason for rejection
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} required autoFocus />
          </label>
          <div className="row">
            <button type="submit" className="button button--stop" disabled={!note.trim() || decide.isPending}>
              Reject
            </button>
            <button type="button" className="link-button" onClick={() => setRejecting(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {decide.error && (
        <p className="error" role="alert">
          {decide.error.message}
        </p>
      )}
    </li>
  );
}
