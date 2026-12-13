import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api, type ApiError } from '@/api';
import type { Project, RepositoryReport } from '@/model';
import { Field } from './dialogs';
import { Choice } from './Quality';

export function AddProjectDialog(props: {
  archived: Project[];
  onClose: () => void;
  onCreated: (p: Project) => void;
}) {
  const qc = useQueryClient();
  const done = (p: Project, message: string) => {
    toast.success(message);
    void qc.invalidateQueries({ queryKey: ['projects'] });
    props.onClose();
    props.onCreated(p);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add a project</DialogTitle>
          <DialogDescription>
            Use a repository on the machine where the factory runs, or let the factory create one.
          </DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="existing">
          <TabsList>
            <TabsTrigger value="existing">Existing repository</TabsTrigger>
            <TabsTrigger value="new">New repository</TabsTrigger>
            {props.archived.length > 0 && <TabsTrigger value="archived">Archived</TabsTrigger>}
          </TabsList>
          <TabsContent value="existing" className="pt-4">
            <Existing onCreated={(p) => done(p, `${p.name} added`)} />
          </TabsContent>
          <TabsContent value="new" className="pt-4">
            <NewRepository onCreated={(p) => done(p, `${p.name} created, and it passes its own checks`)} />
          </TabsContent>
          <TabsContent value="archived" className="grid gap-2 pt-4">
            {props.archived.map((p) => (
              <Archived key={p.id} project={p} onRestored={(r) => done(r, `${r.name} is back`)} />
            ))}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function Archived(props: { project: Project; onRestored: (p: Project) => void }) {
  const restore = useMutation<Project, ApiError>({
    mutationFn: () => api.post(`/projects/${props.project.id}/archive`, { archived: false }),
    onSuccess: props.onRestored,
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
      <span className="min-w-0">
        <span className="block font-medium">{props.project.name}</span>
        <span className="block truncate font-mono text-xs text-muted-foreground">
          {props.project.repositoryPath}
        </span>
      </span>
      <Button size="sm" variant="outline" onClick={() => restore.mutate()} disabled={restore.isPending}>
        Restore
      </Button>
    </div>
  );
}

function Existing({ onCreated }: { onCreated: (p: Project) => void }) {
  const [path, setPath] = useState('');
  const inspect = useMutation<RepositoryReport, ApiError>({
    mutationFn: () => api.post('/repositories/inspect', { path: path.trim() }),
    onError: (e) => toast.error(e.message),
  });
  const create = useMutation<Project, ApiError, RepositoryReport>({
    mutationFn: (r) => api.post('/projects', r.project),
    onSuccess: onCreated,
    onError: (e) => toast.error(e.message),
  });
  const r = inspect.data;
  return (
    <div className="grid gap-4">
      <form className="flex items-end gap-2" onSubmit={(e) => (e.preventDefault(), inspect.mutate())}>
        <div className="flex-1">
          <Field id="ap-path" label="Path">
            <Input
              id="ap-path"
              className="font-mono text-xs"
              placeholder="/home/me/projects/shop"
              value={path}
              onChange={(e) => setPath(e.target.value)}
              required
            />
          </Field>
        </div>
        <Button type="submit" variant="outline" disabled={inspect.isPending}>
          {inspect.isPending ? 'Reading…' : 'Inspect'}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">
        Reads the last commit. Nothing in the repository is changed or run.
      </p>
      {r && (
        <section aria-label="What was found" className="grid gap-4 text-sm">
          <p>
            <span className="font-medium">{r.project.name}</span>, branch {r.branch}: {r.files} files
            {r.languages.length
              ? ` in ${r.languages
                  .slice(0, 3)
                  .map((l) => l.name)
                  .join(', ')}`
              : ''}
            {r.frameworks.length ? `, with ${r.frameworks.join(', ')}` : ''}. {r.tests.files} test file
            {r.tests.files === 1 ? '' : 's'}.
          </p>
          <div className="grid gap-1">
            <h3 className="font-medium">Checks found</h3>
            {r.project.gates.length ? (
              <ul className="grid gap-1 font-mono text-xs">
                {r.project.gates.map((g) => (
                  <li key={g.name}>
                    {g.gate} {g.argv.join(' ')}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                None. Add them in the quality policy before the first task.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              They were not run
              {r.project.sandbox.image ? `. They will run in ${r.project.sandbox.image}` : ''}. Change them
              later in the quality policy.
            </p>
          </div>
          {r.improvements.length > 0 && (
            <div className="grid gap-1">
              <h3 className="font-medium">Suggested improvements</h3>
              <ul className="grid gap-2">
                {r.improvements.map((i) => (
                  <li key={i.title} className="flex items-start gap-2">
                    <Badge variant={i.priority === 'high' ? 'destructive' : 'secondary'}>{i.priority}</Badge>
                    <span>
                      {i.title}
                      <span className="block text-xs text-muted-foreground">{i.why}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex justify-end">
            <Button onClick={() => create.mutate(r)} disabled={create.isPending}>
              Add project
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

function NewRepository({ onCreated }: { onCreated: (p: Project) => void }) {
  const [f, setF] = useState({ name: '', description: '', path: '', template: 'typescript' });
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const create = useMutation<{ project: Project }, ApiError>({
    mutationFn: () => api.post('/repositories', { ...f, path: f.path.trim() }),
    onSuccess: (r) => onCreated(r.project),
    onError: (e) => toast.error(e.message),
  });
  return (
    <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), create.mutate())}>
      <Field id="nr-name" label="Name">
        <Input
          id="nr-name"
          value={f.name}
          onChange={(e) => set('name')(e.target.value)}
          required
          maxLength={120}
        />
      </Field>
      <Field id="nr-description" label="What it is for">
        <Textarea
          id="nr-description"
          rows={2}
          value={f.description}
          onChange={(e) => set('description')(e.target.value)}
        />
      </Field>
      <Field id="nr-path" label="Folder" hint="It must not exist yet, or be empty.">
        <Input
          id="nr-path"
          className="font-mono text-xs"
          placeholder="/home/me/projects/notes"
          value={f.path}
          onChange={(e) => set('path')(e.target.value)}
          required
        />
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          Start with
          <span className="block text-xs text-muted-foreground">
            A README, configuration, one test and a pipeline. It must pass its own checks.
          </span>
        </p>
        <Choice
          label="Template"
          className="w-56"
          value={f.template}
          options={[
            ['typescript', 'TypeScript'],
            ['node', 'JavaScript, no dependencies'],
          ]}
          onChange={set('template')}
        />
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? 'Creating and checking…' : 'Create'}
        </Button>
      </div>
    </form>
  );
}
