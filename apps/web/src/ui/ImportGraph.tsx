import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '../api';
import type { Task } from '../model';

const EXAMPLE = `{
  "tasks": [
    { "ref": "core", "title": "Core module", "objective": "…", "acceptanceCriteria": ["…"], "allowedPaths": ["src/core/**"] },
    { "ref": "api", "title": "API", "objective": "…", "acceptanceCriteria": ["…"], "allowedPaths": ["src/api/**"], "dependsOn": ["core"] }
  ]
}`;

/** Create many tasks with dependencies at once. The API rejects cycles before creating anything. */
export function ImportGraph(props: { projectId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const run = useMutation<Array<{ ref: string; task: Task }>, ApiError, unknown>({
    mutationFn: (body) => api.post(`/projects/${props.projectId}/task-graph`, body),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const submit = () => {
    setParseError(null);
    run.reset();
    try {
      run.mutate(JSON.parse(text) as unknown);
    } catch (e) {
      setParseError(`Not valid JSON: ${(e as Error).message}`);
    }
  };
  return (
    <>
      <button type="button" className="button button--ghost" onClick={() => dialog.current?.showModal()}>
        Import graph
      </button>
      <dialog ref={dialog} className="sheet" aria-labelledby="import-title">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <h2 id="import-title" className="sheet__title">
            Import a task graph
          </h2>
          <p className="muted">
            Each task has a <code>ref</code>; <code>dependsOn</code> lists refs in the file or ids of existing
            tasks. Cycles are rejected and nothing is created unless everything is valid.
          </p>
          <label>
            Graph JSON
            <textarea
              className="mono"
              rows={12}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={EXAMPLE}
              required
            />
          </label>
          <label>
            or load a file
            <input
              type="file"
              accept="application/json,.json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setText(await f.text());
              }}
            />
          </label>
          {(parseError ?? run.error) && (
            <p className="error" role="alert">
              {parseError ?? run.error?.message}
            </p>
          )}
          {run.data && (
            <table className="grid" aria-label="Created tasks">
              <thead>
                <tr>
                  <th>ref</th>
                  <th>key</th>
                  <th>state</th>
                </tr>
              </thead>
              <tbody>
                {run.data.map((c) => (
                  <tr key={c.ref}>
                    <td>{c.ref}</td>
                    <td>{c.task.key}</td>
                    <td>{c.task.state.toLowerCase()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="row row--end">
            <button type="button" className="link-button" onClick={() => dialog.current?.close()}>
              Close
            </button>
            <button type="submit" className="button" disabled={run.isPending || !text.trim()}>
              Create tasks
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
