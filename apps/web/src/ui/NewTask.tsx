import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '../api';
import type { Task } from '../model';

const lines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** Specify a task: objective, acceptance criteria and file scope are required (Gate A). */
export function NewTask(props: { projectId: string; onCreated: (t: Task) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const [form, setForm] = useState({
    title: '',
    objective: '',
    criteria: '',
    scope: '',
    implementer: '',
    reviewer: '',
    planning: 'auto',
    risk: '',
  });
  const create = useMutation<Task, ApiError>({
    mutationFn: () =>
      api.post<Task>('/tasks', {
        projectId: props.projectId,
        title: form.title,
        objective: form.objective,
        acceptanceCriteria: lines(form.criteria),
        allowedPaths: lines(form.scope),
        planning: form.planning,
        ...(form.implementer ? { implementerProvider: form.implementer } : {}),
        ...(form.reviewer ? { reviewerProvider: form.reviewer } : {}),
        ...(form.risk ? { risk: form.risk } : {}),
      }),
    onSuccess: (t) => {
      void qc.invalidateQueries();
      dialog.current?.close();
      setForm((f) => ({ ...f, title: '', objective: '', criteria: '' }));
      props.onCreated(t);
    },
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const providers = ['', 'codex', 'claude-code', 'mock'];
  return (
    <>
      <button type="button" className="button button--ghost" onClick={() => dialog.current?.showModal()}>
        New task
      </button>
      <dialog ref={dialog} className="sheet" aria-labelledby="new-task-title">
        <form
          method="dialog"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <h2 id="new-task-title" className="sheet__title">
            Specify a task
          </h2>
          <label>
            Title
            <input value={form.title} onChange={set('title')} required maxLength={200} />
          </label>
          <label>
            Objective
            <textarea value={form.objective} onChange={set('objective')} required rows={3} />
          </label>
          <div className="sheet__cols">
            <label>
              Acceptance criteria <small>one per line</small>
              <textarea value={form.criteria} onChange={set('criteria')} required rows={4} />
            </label>
            <label>
              File scope <small>globs, one per line</small>
              <textarea
                className="mono"
                value={form.scope}
                onChange={set('scope')}
                required
                rows={4}
                placeholder={'src/**\ntest/**'}
              />
            </label>
          </div>
          <div className="sheet__cols sheet__cols--4">
            <label>
              Implementer
              <select value={form.implementer} onChange={set('implementer')}>
                {providers.map((p) => (
                  <option key={p} value={p}>
                    {p || 'routed'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Reviewer
              <select value={form.reviewer} onChange={set('reviewer')}>
                {providers.map((p) => (
                  <option key={p} value={p}>
                    {p || 'routed'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Planning
              <select value={form.planning} onChange={set('planning')}>
                {['auto', 'none', 'single', 'dual'].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label>
              Risk
              <select value={form.risk} onChange={set('risk')}>
                {['', 'low', 'medium', 'high', 'critical'].map((p) => (
                  <option key={p} value={p}>
                    {p || 'classified'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {create.error && (
            <p className="error" role="alert">
              {create.error.message}
            </p>
          )}
          <div className="row row--end">
            <button type="button" className="link-button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button type="submit" className="button" disabled={create.isPending}>
              Create task
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
