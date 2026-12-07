import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '../api';
import type { Project } from '../model';

/** Scheduling and budget for the current project (PATCH /projects/:id). */
export function ProjectSettings(props: { project: Project }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const p = props.project;
  const initial = () => ({
    autoRun: p.scheduling.autoRun,
    usd: p.budget.usd !== undefined ? String(p.budget.usd) : '',
    tokens: p.budget.tokens !== undefined ? String(p.budget.tokens) : '',
  });
  const [form, setForm] = useState(initial);
  // Re-sync the form when the project (or its saved settings) change.
  useEffect(() => setForm(initial()), [p.id, p.scheduling.autoRun, p.budget.usd, p.budget.tokens]);
  const save = useMutation<Project, ApiError>({
    mutationFn: () =>
      api.patch<Project>(`/projects/${p.id}`, {
        scheduling: { autoRun: form.autoRun },
        budget: {
          ...(form.usd.trim() ? { usd: Number(form.usd) } : {}),
          ...(form.tokens.trim() ? { tokens: Math.round(Number(form.tokens)) } : {}),
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries();
      dialog.current?.close();
    },
  });
  return (
    <>
      <button type="button" className="button button--ghost" onClick={() => dialog.current?.showModal()}>
        Settings
      </button>
      <dialog ref={dialog} className="sheet" aria-labelledby="settings-title">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <h2 id="settings-title" className="sheet__title">
            {p.name}
          </h2>
          <p className="muted mono">
            {p.repositoryPath} · {p.defaultBranch} · {p.integration.mode}
            {p.integration.mode === 'pull-request' ? ` via ${p.integration.remote}` : ''}
          </p>
          <label className="check">
            <input
              type="checkbox"
              checked={form.autoRun}
              onChange={(e) => setForm((f) => ({ ...f, autoRun: e.target.checked }))}
            />
            <span>
              Auto-run{' '}
              <small>start READY tasks automatically, including dependents released by a merge</small>
            </span>
          </label>
          <div className="sheet__cols">
            <label>
              Budget (USD) <small>blank = no limit</small>
              <input
                type="number"
                min="0.01"
                step="0.01"
                inputMode="decimal"
                value={form.usd}
                onChange={(e) => setForm((f) => ({ ...f, usd: e.target.value }))}
              />
            </label>
            <label>
              Budget (tokens) <small>blank = no limit</small>
              <input
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                value={form.tokens}
                onChange={(e) => setForm((f) => ({ ...f, tokens: e.target.value }))}
              />
            </label>
          </div>
          {save.error && (
            <p className="error" role="alert">
              {save.error.message}
            </p>
          )}
          <div className="row row--end">
            <button type="button" className="link-button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button type="submit" className="button" disabled={save.isPending}>
              Save settings
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
