import { useMemo } from 'react';
import { parseUnifiedDiff } from '../diff';
import type { TaskDiff } from '../model';
import { shortSha } from '../format';

export function DiffView(props: { diff: TaskDiff }) {
  const files = useMemo(() => parseUnifiedDiff(props.diff.patch), [props.diff.patch]);
  if (!props.diff.headSha) return <p className="muted">No branch yet: the task has not produced a change.</p>;
  if (!files.length) return <p className="muted">The branch has no changes against its baseline.</p>;
  return (
    <div className="diff">
      <p className="diff__range mono">
        {props.diff.branch} · {shortSha(props.diff.baseSha)}..{shortSha(props.diff.headSha)}
      </p>
      {files.map((f) => {
        const stat = props.diff.files.find((s) => s.path === f.path);
        return (
          <details key={f.path} className="diff__file" open={files.length <= 6}>
            <summary>
              <span className={`diff__status diff__status--${f.status}`}>{f.status[0]!.toUpperCase()}</span>
              <span className="mono">{f.path}</span>
              {stat && (
                <span className="diff__stat">
                  <ins>+{stat.added}</ins> <del>−{stat.removed}</del>
                </span>
              )}
            </summary>
            {f.binary && <p className="muted">Binary file</p>}
            {f.hunks.map((h, hi) => (
              <table key={hi} className="diff__hunk">
                <caption className="mono">{h.header}</caption>
                <tbody>
                  {h.lines.map((l, li) => (
                    <tr key={li} className={`diff__line diff__line--${l.kind}`}>
                      <td className="diff__no" aria-hidden="true">
                        {l.oldNo ?? ''}
                      </td>
                      <td className="diff__no" aria-hidden="true">
                        {l.newNo ?? ''}
                      </td>
                      <td className="diff__code">
                        <span className="sr-only">
                          {l.kind === 'add' ? 'added' : l.kind === 'del' ? 'removed' : ''}
                        </span>
                        {l.text || ' '}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </details>
        );
      })}
    </div>
  );
}
