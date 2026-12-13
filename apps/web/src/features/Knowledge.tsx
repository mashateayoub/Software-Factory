import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BookOpen, Check, Plus, X } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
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
import type {
  InstructionFiles,
  KnowledgeEntry,
  KnowledgeKind,
  KnowledgeVersion,
  SkillList,
  Task,
} from '@/model';
import { Field } from './dialogs';

const KINDS: Array<[KnowledgeKind, string, string]> = [
  ['decision', 'Decisions', 'Architectural and product decisions agents must respect'],
  ['convention', 'Conventions', 'How things are done in this project'],
  ['skill', 'Skills', 'Reusable instructions for a kind of work'],
  ['lesson', 'Lessons', 'Learned from past outcomes and approved by the team'],
];

export function Knowledge({
  projectId,
  onOpenTask,
}: {
  projectId: string;
  onOpenTask: (id: string) => void;
}) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<KnowledgeEntry | null>(null);
  const list = useQuery({
    queryKey: ['knowledge', projectId],
    queryFn: () => api.get<KnowledgeEntry[]>(`/projects/${projectId}/knowledge`),
  });
  const review = useQuery({
    queryKey: ['knowledge', projectId, 'review'],
    queryFn: () =>
      api.get<Array<{ entry: KnowledgeEntry; reasons: string[] }>>(`/projects/${projectId}/knowledge-review`),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['knowledge', projectId] });
    void qc.invalidateQueries({ queryKey: ['skills', projectId] });
    void qc.invalidateQueries({ queryKey: ['instructions', projectId] });
    void qc.invalidateQueries({ queryKey: ['context'] }); // task context previews depend on knowledge
  };
  const setStatus = useMutation<
    KnowledgeEntry,
    ApiError,
    { id: string; version: number; status: KnowledgeEntry['status'] }
  >({
    mutationFn: ({ id, ...body }) => api.patch(`/knowledge/${id}`, body),
    onSuccess: (k) => {
      toast.success(k.status === 'active' ? `"${k.title}" is now given to agents` : `"${k.title}" archived`);
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const confirm = useMutation<KnowledgeEntry, ApiError, string>({
    mutationFn: (id) => api.post(`/knowledge/${id}/confirm`),
    onSuccess: (k) => {
      toast.success(`"${k.title}" confirmed`);
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const entries = list.data ?? [];
  const proposed = entries.filter((k) => k.status === 'proposed');
  const active = entries.filter((k) => k.status === 'active');
  const archived = entries.filter((k) => k.status === 'archived').length;
  const reasons = new Map((review.data ?? []).map((r) => [r.entry.id, r.reasons]));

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
                      onClick={() => setStatus.mutate({ id: k.id, version: k.version, status: 'active' })}
                      disabled={setStatus.isPending}
                    >
                      <Check /> Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setStatus.mutate({ id: k.id, version: k.version, status: 'archived' })}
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

        {!!review.data?.length && (
          <Card className="border-status-attention/50">
            <CardHeader>
              <CardTitle className="text-base">To look at again ({review.data.length})</CardTitle>
              <CardDescription>
                These may no longer be right. Nothing is changed until you decide.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2">
              {review.data.map(({ entry, reasons: why }) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm"
                >
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{entry.title}</span>
                    <span className="block text-xs text-muted-foreground">{why.join('; ')}</span>
                  </span>
                  <span className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setOpen(entry)}>
                      Open
                    </Button>
                    {!(entry.expiresAt && Date.parse(entry.expiresAt) <= Date.now()) && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => confirm.mutate(entry.id)}
                        disabled={confirm.isPending}
                      >
                        Still right
                      </Button>
                    )}
                  </span>
                </div>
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
                  <Entry entry={k} stale={reasons.has(k.id)} />
                  <div className="mt-2 -ml-2 flex gap-1 text-muted-foreground">
                    <Button size="sm" variant="ghost" onClick={() => setOpen(k)}>
                      Details
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setStatus.mutate({ id: k.id, version: k.version, status: 'archived' })}
                    >
                      Archive
                    </Button>
                  </div>
                </article>
              ))}
            </section>
          );
        })}

        <Skills projectId={projectId} onChanged={refresh} />
        <Instructions projectId={projectId} onOpenTask={onOpenTask} />

        {archived > 0 && (
          <p className="text-xs text-muted-foreground">
            {archived} archived entr{archived === 1 ? 'y' : 'ies'} not shown.
          </p>
        )}
      </div>
      <AddKnowledgeDialog open={adding} onOpenChange={setAdding} projectId={projectId} />
      {open && (
        <EntryDialog
          key={`${open.id}:${open.version}`}
          entry={open}
          onClose={() => setOpen(null)}
          onChanged={refresh}
        />
      )}
    </div>
  );
}

/** The day as a date field wants it, in the time zone of the person looking at it. */
const localDay = (iso: string) => {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** Edit an entry, see what it said before, or remove it for good. */
function EntryDialog(props: { entry: KnowledgeEntry; onClose: () => void; onChanged: () => void }) {
  const k = props.entry;
  const [body, setBody] = useState(k.body);
  const [reason, setReason] = useState('');
  const [expires, setExpires] = useState(k.expiresAt ? localDay(k.expiresAt) : '');
  const [removing, setRemoving] = useState(false);
  const versions = useQuery({
    queryKey: ['knowledge-versions', k.id, k.version],
    queryFn: () => api.get<KnowledgeVersion[]>(`/knowledge/${k.id}/versions`),
  });
  const done = (text: string) => {
    toast.success(text);
    props.onChanged();
    props.onClose();
  };
  const save = useMutation<KnowledgeEntry, ApiError>({
    mutationFn: () =>
      api.patch(`/knowledge/${k.id}`, {
        version: k.version,
        ...(body !== k.body ? { body } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        expiresAt: expires ? new Date(`${expires}T00:00:00`).toISOString() : null,
      }),
    onSuccess: () => done(`"${k.title}" saved`),
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation<KnowledgeEntry, ApiError>({
    mutationFn: () => api.delete(`/knowledge/${k.id}`),
    onSuccess: () => done(`"${k.title}" deleted`),
    onError: (e) => toast.error(e.message),
  });
  const older = (versions.data ?? []).filter((v) => v.version !== k.version);
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), save.mutate())}>
          <DialogHeader>
            <DialogTitle>{k.title}</DialogTitle>
            <DialogDescription>
              Version {k.version}, by {versions.data?.[0]?.author ?? k.createdBy}. Earlier versions are kept,
              so it stays clear what an agent was told.
            </DialogDescription>
          </DialogHeader>
          <Field
            id="ke-body"
            label="Content"
            {...(k.skill
              ? { hint: 'The text of a skill comes from its files. Change them and use the new version.' }
              : {})}
          >
            <Textarea
              id="ke-body"
              rows={7}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              readOnly={!!k.skill}
              required
              maxLength={k.skill ? undefined : 4000}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ke-reason" label="Why it changes" hint="Kept with the new version.">
              <Input
                id="ke-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={500}
              />
            </Field>
            <Field id="ke-expires" label="Valid until" hint="From then on agents no longer get it.">
              <Input
                id="ke-expires"
                type="date"
                value={expires}
                onChange={(e) => setExpires(e.target.value)}
              />
            </Field>
          </div>
          {older.length > 0 && (
            <section aria-label="Earlier versions" className="grid gap-2">
              <h3 className="text-sm font-medium">Earlier versions</h3>
              {older.map((v) => (
                <details key={v.version} className="rounded-md border p-3 text-sm">
                  <summary className="cursor-pointer">
                    Version {v.version}, {new Date(v.createdAt).toLocaleDateString()}, by {v.author}
                  </summary>
                  <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{v.content?.body}</p>
                </details>
              ))}
            </section>
          )}
          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              className="text-destructive"
              onClick={() => setRemoving(true)}
            >
              Delete
            </Button>
            <span className="flex gap-2">
              <Button type="button" variant="outline" onClick={props.onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={save.isPending}>
                Save
              </Button>
            </span>
          </DialogFooter>
        </form>
        <AlertDialog open={removing} onOpenChange={setRemoving}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete “{k.title}”?</AlertDialogTitle>
              <AlertDialogDescription>
                The text of every version is removed for good. Only the title remains, so that past work can
                still be explained. To stop using it and keep the text, archive it instead.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep</AlertDialogCancel>
              <AlertDialogAction onClick={() => remove.mutate()}>Delete for good</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}

function Skills({ projectId, onChanged }: { projectId: string; onChanged: () => void }) {
  const list = useQuery({
    queryKey: ['skills', projectId],
    queryFn: () => api.get<SkillList>(`/projects/${projectId}/skills`),
  });
  const use = useMutation<KnowledgeEntry, ApiError, { id: string; origin: string; checksum: string }>({
    mutationFn: (body) => api.post(`/projects/${projectId}/skills`, body),
    onSuccess: (k) => {
      toast.success(`"${k.title}" is now given to agents`);
      onChanged();
    },
    onError: (e) => toast.error(e.message),
  });
  const open = (list.data?.skills ?? []).filter((s) => s.used?.status !== 'active' || s.update);
  if (!open.length && !list.data?.invalid.length) return null;
  return (
    <section aria-label="Available skills" className="grid gap-3">
      <div>
        <h3 className="text-sm font-medium">Available skills</h3>
        <p className="text-xs text-muted-foreground">
          Checked know-how for a kind of work. Read one before you use it: agents will follow it.
        </p>
      </div>
      <div className="divide-y rounded-lg border">
        {open.map((s) => (
          <div key={`${s.origin}:${s.id}`} className="flex items-start justify-between gap-4 p-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {s.name}{' '}
                <span className="font-normal text-muted-foreground">
                  version {s.version}
                  {s.origin === 'project' ? ', from this repository' : ''}
                </span>
              </p>
              <details>
                <summary className="cursor-pointer text-xs text-muted-foreground">{s.description}</summary>
                <p className="mt-2 max-h-72 overflow-y-auto text-xs whitespace-pre-wrap">{s.text}</p>
              </details>
            </div>
            <Button
              size="sm"
              variant="outline"
              aria-label={`${s.update ? 'Update' : 'Use'} ${s.name}`}
              onClick={() => use.mutate({ id: s.id, origin: s.origin, checksum: s.checksum })}
              disabled={use.isPending}
            >
              {s.update ? 'Update' : 'Use'}
            </Button>
          </div>
        ))}
        {list.data?.invalid.map((s) => (
          <p key={`${s.origin}:${s.id}`} className="p-3 text-sm text-destructive">
            {s.reason}
          </p>
        ))}
      </div>
    </section>
  );
}

const FILE_STATE = {
  current: 'up to date',
  missing: 'does not exist yet',
  outdated: 'out of date',
  unmanaged: 'written by hand; a section will be added',
} as const;

function Instructions({ projectId, onOpenTask }: { projectId: string; onOpenTask: (id: string) => void }) {
  const qc = useQueryClient();
  const state = useQuery({
    queryKey: ['instructions', projectId],
    queryFn: () => api.get<InstructionFiles>(`/projects/${projectId}/instructions`),
    retry: false,
  });
  const propose = useMutation<Task, ApiError>({
    mutationFn: () => api.post(`/projects/${projectId}/instructions`),
    onSuccess: (t) => {
      toast.success(`${t.key} created`);
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      onOpenTask(t.id);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <section aria-label="Instruction files" className="grid gap-3">
      <div>
        <h3 className="text-sm font-medium">Instruction files</h3>
        <p className="text-xs text-muted-foreground">
          AGENTS.md and CLAUDE.md in the repository, written from this knowledge and the project's checks.
          Text outside their marked section stays yours.
        </p>
      </div>
      {state.error && <p className="text-sm text-destructive">{state.error.message}</p>}
      {state.data && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm">
          <ul>
            {state.data.files.map((f) => (
              <li key={f.path}>
                <span className="font-mono text-xs">{f.path}</span>{' '}
                <span className="text-muted-foreground">{FILE_STATE[f.state]}</span>
              </li>
            ))}
          </ul>
          <Button
            size="sm"
            variant="outline"
            onClick={() => propose.mutate()}
            disabled={propose.isPending || state.data.upToDate}
          >
            Propose an update
          </Button>
        </div>
      )}
    </section>
  );
}

function Entry({ entry: k, stale = false }: { entry: KnowledgeEntry; stale?: boolean }) {
  return (
    <>
      <p className="text-sm font-medium">{k.title}</p>
      <p className="mt-1 line-clamp-6 text-sm whitespace-pre-wrap text-muted-foreground">{k.body}</p>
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
        {stale && <Badge className="bg-status-attention/15 font-normal text-foreground">Look at again</Badge>}
        {k.expiresAt && (
          <Badge variant="secondary" className="font-normal">
            {Date.parse(k.expiresAt) <= Date.now() ? 'Expired' : 'Until'}{' '}
            {new Date(k.expiresAt).toLocaleDateString()}
          </Badge>
        )}
        {k.skill && (
          <Badge variant="secondary" className="font-normal">
            Skill version {k.skill.manifest.version}
          </Badge>
        )}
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
