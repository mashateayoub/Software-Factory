import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/api';
import { ago } from '@/format';
import type { PromptSummary } from '@/model';

/** Read-only: what agents are told, and every earlier version of it. */
export function PromptsDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [template, setTemplate] = useState('mode.implement');
  const [chosen, setChosen] = useState<number | null>(null); // null = the active version
  const list = useQuery({
    queryKey: ['prompts'],
    queryFn: () => api.get<PromptSummary[]>('/prompts'),
    enabled: props.open,
  });
  const all = list.data ?? [];
  const versions = all.filter((p) => p.template === template).sort((a, b) => b.version - a.version);
  const current = versions.find((v) => (chosen === null ? v.status === 'active' : v.version === chosen));
  const text = useQuery({
    queryKey: ['prompt', template, current?.version],
    queryFn: () =>
      api.get<PromptSummary & { content: string }>(
        `/prompts/${encodeURIComponent(template)}?version=${current!.version}`,
      ),
    enabled: props.open && !!current,
    staleTime: Infinity, // a version never changes
  });
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_auto_minmax(0,1fr)] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Prompts</DialogTitle>
          <DialogDescription>
            What agents are asked to do. Every version is kept, and each execution records the ones it used.
            Safety rules are part of the code and are not shown here.
          </DialogDescription>
        </DialogHeader>
        {list.error ? (
          <p className="text-sm text-status-stopped">{(list.error as Error).message}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={template} onValueChange={(t) => (setTemplate(t), setChosen(null))}>
                <SelectTrigger aria-label="Prompt" className="h-8 w-64 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set(all.map((p) => p.template))].map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {current && (
                <Select value={String(current.version)} onValueChange={(v) => setChosen(Number(v))}>
                  <SelectTrigger aria-label="Version" className="h-8 w-36 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {versions.map((v) => (
                      <SelectItem key={v.version} value={String(v.version)}>
                        v{v.version} · {v.status}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {current && (
                <p className="text-xs text-muted-foreground">
                  by {current.author}, {ago(current.createdAt)} ago ·{' '}
                  <span className="font-mono">{current.checksum.slice(0, 12)}</span>
                </p>
              )}
            </div>
            <div className="min-h-0 overflow-y-auto">
              {current && <p className="mb-3 text-sm">{current.description}</p>}
              {text.data ? (
                <pre
                  aria-label="Prompt text"
                  className="rounded-md border bg-muted/40 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap"
                >
                  {text.data.content}
                </pre>
              ) : (
                <Skeleton className="h-40 w-full" />
              )}
              {!!current?.variables.length && (
                <p className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  Filled in for each execution:
                  {current.variables.map((v) => (
                    <Badge key={v} variant="outline" className="font-mono font-normal">
                      {v}
                    </Badge>
                  ))}
                </p>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
