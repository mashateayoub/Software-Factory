import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { parseUnifiedDiff } from '@/diff';
import { shortSha } from '@/format';
import type { TaskDiff } from '@/model';

export function DiffView({ diff }: { diff: TaskDiff }) {
  const files = useMemo(() => parseUnifiedDiff(diff.patch), [diff.patch]);
  if (!diff.headSha) return <p className="text-sm text-muted-foreground">No changes yet.</p>;
  if (!files.length)
    return <p className="text-sm text-muted-foreground">The branch has no changes against its baseline.</p>;
  return (
    <div className="grid gap-3">
      <p className="font-mono text-xs text-muted-foreground">
        {diff.branch} · {shortSha(diff.baseSha)}..{shortSha(diff.headSha)}
      </p>
      {files.map((f) => {
        const stat = diff.files.find((s) => s.path === f.path);
        return (
          <details key={f.path} open={files.length <= 6} className="overflow-hidden rounded-md border">
            <summary className="flex cursor-pointer items-center gap-2 bg-muted/50 px-3 py-2 text-sm">
              <span className="font-mono text-xs">{f.path}</span>
              <span className="text-xs text-muted-foreground">{f.status}</span>
              {stat && (
                <span className="ml-auto font-mono text-xs">
                  <span className="text-status-clear">+{stat.added}</span>{' '}
                  <span className="text-status-stopped">−{stat.removed}</span>
                </span>
              )}
            </summary>
            {f.hunks.map((h, hi) => (
              <table key={hi} className="w-full border-collapse font-mono text-xs leading-5">
                <caption className="bg-muted/30 px-3 py-1 text-left text-muted-foreground">
                  {h.header}
                </caption>
                <tbody>
                  {h.lines.map((l, li) => (
                    <tr
                      key={li}
                      className={cn(
                        l.kind === 'add' && 'bg-status-clear/10',
                        l.kind === 'del' && 'bg-status-stopped/10',
                      )}
                    >
                      <td
                        className="w-10 px-2 text-right text-muted-foreground select-none"
                        aria-hidden="true"
                      >
                        {l.oldNo ?? ''}
                      </td>
                      <td
                        className="w-10 px-2 text-right text-muted-foreground select-none"
                        aria-hidden="true"
                      >
                        {l.newNo ?? ''}
                      </td>
                      <td className="px-3 break-all whitespace-pre-wrap">
                        <span className="text-muted-foreground select-none">
                          {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
                        </span>{' '}
                        {l.text}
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
