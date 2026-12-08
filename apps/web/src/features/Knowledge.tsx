import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BookOpen, Check, Plus, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api, type ApiError } from '@/api';
import type { KnowledgeEntry, KnowledgeKind } from '@/model';

const KINDS: Array<[KnowledgeKind, string, string]> = [
  ['decision', 'Decisions', 'Architectural and product decisions agents must respect'],
  ['convention', 'Conventions', 'How things are done in this project'],
  ['skill', 'Skills', 'Reusable instructions for a kind of work'],
  ['lesson', 'Lessons', 'Learned from past outcomes and approved by the team'],
];

export function Knowledge({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const list = useQuery({
    queryKey: ['knowledge', projectId],
    queryFn: () => api.get<KnowledgeEntry[]>(`/projects/${projectId}/knowledge`),
  });
  const setStatus = useMutation<KnowledgeEntry, ApiError, { id: string; status: KnowledgeEntry['status'] }>({
    mutationFn: ({ id, status }) => api.patch(`/knowledge/${id}`, { status }),
    onSuccess: (k) => {
      toast.success(k.status === 'active' ? `"${k.title}" is now given to agents` : `"${k.title}" archived`);
      void qc.invalidateQueries({ queryKey: ['knowledge', projectId] });
      void qc.invalidateQueries({ queryKey: ['context'] }); // task context previews depend on knowledge
    },
    onError: (e) => toast.error(e.message),
  });
  const entries = list.data ?? [];
  const proposed = entries.filter((k) => k.status === 'proposed');
  const active = entries.filter((k) => k.status === 'active');
  const archived = entries.filter((k) => k.status === 'archived').length;

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto grid max-w-4xl gap-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">Knowledge</h2>
            <p className="text-sm text-muted-foreground">
              Given to agents as context when it applies to a task's files, role and kind. Only active entries
              are used.
            </p>
          </div>
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add knowledge
          </Button>
        </div>

        {proposed.length > 0 && (
          <Card className="border-status-attention/50">
            <CardHeader>
              <CardTitle className="text-base">Proposed lessons ({proposed.length})</CardTitle>
              <CardDescription>
                Captured from repaired review findings. Agents receive them only after you approve them.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3">
              {proposed.map((k) => (
                <article
                  key={k.id}
                  aria-label={`Proposed lesson ${k.title}`}
                  className="rounded-md border p-3"
                >
                  <Entry entry={k} />
                  <div className="mt-3 flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => setStatus.mutate({ id: k.id, status: 'active' })}
                      disabled={setStatus.isPending}
                    >
                      <Check /> Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setStatus.mutate({ id: k.id, status: 'archived' })}
                      disabled={setStatus.isPending}
                    >
                      <X /> Dismiss
                    </Button>
                  </div>
                </article>
              ))}
            </CardContent>
          </Card>
        )}

        {!active.length && !proposed.length && (
          <Card>
            <CardContent className="flex items-center gap-3 py-8 text-sm text-muted-foreground">
              <BookOpen className="size-5" aria-hidden="true" />
              No knowledge yet. Add the conventions and decisions agents should follow.
            </CardContent>
          </Card>
        )}

        {KINDS.map(([kind, label, hint]) => {
          const items = active.filter((k) => k.kind === kind);
          if (!items.length) return null;
          return (
            <section key={kind} aria-label={label} className="grid gap-3">
              <div>
                <h3 className="text-sm font-medium">{label}</h3>
                <p className="text-xs text-muted-foreground">{hint}</p>
              </div>
              {items.map((k) => (
                <article key={k.id} aria-label={k.title} className="rounded-lg border bg-card p-4 shadow-xs">
                  <Entry entry={k} />
                  <Button
                    size="sm"
                    variant="ghost"
                    className="mt-2 -ml-2 text-muted-foreground"
                    onClick={() => setStatus.mutate({ id: k.id, status: 'archived' })}
                  >
                    Archive
                  </Button>
                </article>
              ))}
            </section>
          );
        })}
        {archived > 0 && (
          <p className="text-xs text-muted-foreground">
            {archived} archived entr{archived === 1 ? 'y' : 'ies'} not shown.
          </p>
        )}
      </div>
      <AddKnowledgeDialog open={adding} onOpenChange={setAdding} projectId={projectId} />
    </div>
  );
}

function Entry({ entry: k }: { entry: KnowledgeEntry }) {
  return (
    <>
      <p className="text-sm font-medium">{k.title}</p>
      <p className="mt-1 text-sm whitespace-pre-wrap text-muted-foreground">{k.body}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {k.appliesTo.length ? (
          k.appliesTo.map((g) => (
            <Badge key={g} variant="outline" className="font-mono font-normal">
              {g}
            </Badge>
          ))
        ) : (
          <Badge variant="outline" className="font-normal">
            Whole project
          </Badge>
        )}
        {k.roles.map((r) => (
          <Badge key={r} variant="secondary" className="font-normal">
            {r}
          </Badge>
        ))}
        {k.source === 'factory' && (
          <Badge variant="secondary" className="font-normal">
            From {k.provenance.taskKey ?? 'a task'}
          </Badge>
        )}
      </div>
    </>
  );
}

function AddKnowledgeDialog(props: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string }) {
  const qc = useQueryClient();
  const empty = { kind: 'convention' as KnowledgeKind, title: '', body: '', appliesTo: '' };
  const [f, setF] = useState(empty);
  const add = useMutation<KnowledgeEntry, ApiError>({
    mutationFn: () =>
      api.post(`/projects/${props.projectId}/knowledge`, {
        kind: f.kind,
        title: f.title,
        body: f.body,
        appliesTo: f.appliesTo
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    onSuccess: (k) => {
      toast.success(`Added "${k.title}"`);
      void qc.invalidateQueries({ queryKey: ['knowledge', props.projectId] });
      void qc.invalidateQueries({ queryKey: ['context'] });
      setF(empty);
      props.onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), add.mutate())}>
          <DialogHeader>
            <DialogTitle>Add knowledge</DialogTitle>
            <DialogDescription>
              Agents receive it when it applies to a task. It is active immediately.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="kn-kind">Kind</Label>
            <Select value={f.kind} onValueChange={(v) => setF((s) => ({ ...s, kind: v as KnowledgeKind }))}>
              <SelectTrigger id="kn-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KINDS.map(([k, label]) => (
                  <SelectItem key={k} value={k}>
                    {label.replace(/s$/, '')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="kn-title">Title</Label>
            <Input
              id="kn-title"
              value={f.title}
              onChange={(e) => setF((s) => ({ ...s, title: e.target.value }))}
              required
              maxLength={200}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="kn-body">Content</Label>
            <Textarea
              id="kn-body"
              rows={5}
              value={f.body}
              onChange={(e) => setF((s) => ({ ...s, body: e.target.value }))}
              required
              maxLength={4000}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="kn-scope">Applies to</Label>
            <Textarea
              id="kn-scope"
              rows={2}
              className="font-mono text-xs"
              placeholder="src/db/**"
              value={f.appliesTo}
              onChange={(e) => setF((s) => ({ ...s, appliesTo: e.target.value }))}
            />
            <p className="text-xs text-muted-foreground">
              File globs, one per line. Leave empty for the whole project.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={add.isPending}>
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
