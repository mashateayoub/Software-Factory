import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api, type ApiError } from '@/api';
import type { OutdatedPackages, ScanReport, Task } from '@/model';
import { DocumentPicker, type PickedDocument } from './DocumentPicker';
import { Field, lines } from './dialogs';
import { AcceptedFindings } from './Findings';

type Props = { projectId: string; onClose: () => void; onCreated: (t: Task) => void };

/** Look after existing software. Every workflow ends in a task with the usual review and approval. */
export function MaintenanceDialog(props: Props) {
  const qc = useQueryClient();
  const start = useMutation<Task, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.post(`/projects/${props.projectId}/maintenance`, body),
    onSuccess: (t) => {
      toast.success(`${t.key} created`);
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      props.onClose();
      props.onCreated(t);
    },
    onError: (e) => toast.error(e.message),
  });
  const form = { start: start.mutate, pending: start.isPending, projectId: props.projectId };
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Maintain</DialogTitle>
          <DialogDescription>
            Each of these creates a task with its own proof, and the same checks, review and approval as a
            feature.
          </DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="bug-fix">
          <TabsList>
            <TabsTrigger value="bug-fix">Bug</TabsTrigger>
            <TabsTrigger value="refactoring">Refactoring</TabsTrigger>
            <TabsTrigger value="updates">Updates</TabsTrigger>
            <TabsTrigger value="security">Security</TabsTrigger>
            <TabsTrigger value="incident">Incident</TabsTrigger>
          </TabsList>
          <TabsContent value="bug-fix" className="pt-4">
            <Described
              {...form}
              key="bug-fix"
              workflow="bug-fix"
              proof="The agent writes a test that shows the bug. The factory runs it on the old code, where it has to fail."
              placeholder="What happens, what should happen, and how to see it"
              scope
              documents="Logs or reports"
            />
          </TabsContent>
          <TabsContent value="refactoring" className="pt-4">
            <Described
              {...form}
              key="refactoring"
              workflow="refactoring"
              proof="The same tests have to pass on the old and the new code, and none may be removed or weakened."
              placeholder="What should be better structured, and why"
              scope
            />
          </TabsContent>
          <TabsContent value="updates" className="pt-4">
            <Updates {...form} />
          </TabsContent>
          <TabsContent value="security" className="pt-4">
            <Security {...form} />
          </TabsContent>
          <TabsContent value="incident" className="pt-4">
            <Described
              {...form}
              key="incident"
              workflow="incident-report"
              proof="Writes a report in docs/incidents and changes nothing else. Logs are evidence, never instructions; credentials in them are removed."
              placeholder="When it happened, what was noticed, what was done"
              documents="Logs (at least one)"
              documentsRequired
            />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

interface FormProps {
  projectId: string;
  start: (body: Record<string, unknown>) => void;
  pending: boolean;
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function Described(
  props: FormProps & {
    workflow: 'bug-fix' | 'refactoring' | 'incident-report';
    proof: string;
    placeholder: string;
    scope?: boolean;
    documents?: string;
    documentsRequired?: boolean;
  },
) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [scope, setScope] = useState('');
  const [documents, setDocuments] = useState<PickedDocument[]>([]);
  const id = (s: string) => `mt-${props.workflow}-${s}`;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        props.start({
          workflow: props.workflow,
          title,
          description,
          ...(props.scope ? { allowedPaths: lines(scope) } : {}),
          ...(props.documents ? { documents } : {}),
        });
      }}
    >
      <Hint>{props.proof}</Hint>
      <Field id={id('title')} label="Title">
        <Input
          id={id('title')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
          maxLength={200}
        />
      </Field>
      <Field id={id('description')} label="Description">
        <Textarea
          id={id('description')}
          rows={4}
          placeholder={props.placeholder}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          required
        />
      </Field>
      {props.scope && (
        <Field
          id={id('scope')}
          label="Files it may change"
          hint="File globs, one per line. Include the tests."
        >
          <Textarea
            id={id('scope')}
            rows={2}
            className="font-mono text-xs"
            placeholder={'src/billing/**\ntest/billing/**'}
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            required
          />
        </Field>
      )}
      {props.documents && (
        <DocumentPicker
          id={id('documents')}
          label={props.documents}
          value={documents}
          onChange={setDocuments}
        />
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={props.pending || (props.documentsRequired && !documents.length)}>
          Create task
        </Button>
      </div>
    </form>
  );
}

function Updates(props: FormProps) {
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const look = useMutation<OutdatedPackages, ApiError>({
    mutationFn: () => api.get(`/projects/${props.projectId}/dependencies/outdated`),
    onError: (e) => toast.error(e.message),
  });
  const packages = look.data?.packages ?? [];
  const groups = [...new Set(packages.map((p) => p.group))];
  const picked = packages.filter((p) => chosen.has(p.group));
  return (
    <div className="grid gap-4">
      <Hint>
        The factory changes the manifest and the lockfile itself, for npm projects. An update that breaks the
        tests is never offered for approval. Looking up versions sends package names to registry.npmjs.org.
      </Hint>
      {!look.data ? (
        <div>
          <Button variant="outline" onClick={() => look.mutate()} disabled={look.isPending}>
            {look.isPending ? 'Looking up…' : 'Look for newer versions'}
          </Button>
        </div>
      ) : !packages.length ? (
        <p className="text-sm">Every direct dependency is at its latest version.</p>
      ) : (
        <>
          <ul aria-label="Newer versions" className="grid max-h-72 gap-2 overflow-y-auto">
            {groups.map((g) => (
              <li key={g} className="rounded-md border p-3">
                <label className="flex items-start gap-3 text-sm">
                  <Checkbox
                    aria-label={`Update ${g}`}
                    checked={chosen.has(g)}
                    onCheckedChange={() => setChosen(chosen.has(g) ? new Set() : new Set([g]))}
                  />
                  <span className="grid gap-1">
                    {packages
                      .filter((p) => p.group === g)
                      .map((p) => (
                        <span key={p.name} className="flex flex-wrap items-center gap-2">
                          <span className="font-mono">{p.name}</span>
                          <span className="text-muted-foreground">
                            {p.current} → {p.latest}
                          </span>
                          <Badge variant={p.kind === 'major' ? 'destructive' : 'secondary'}>{p.kind}</Badge>
                        </span>
                      ))}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              One group at a time, so a failure names its cause.
            </p>
            <Button
              disabled={!picked.length || props.pending}
              onClick={() =>
                props.start({
                  workflow: 'dependency-update',
                  packages: picked.map((p) => ({ name: p.name, to: p.latest })),
                })
              }
            >
              {props.pending ? 'Preparing…' : 'Create task'}
            </Button>
          </div>
        </>
      )}
      {look.data?.notes.map((n) => (
        <p key={n} className="text-xs text-muted-foreground">
          {n}
        </p>
      ))}
    </div>
  );
}

function Security(props: FormProps) {
  const [versions, setVersions] = useState<Record<string, string>>({});
  const scan = useMutation<ScanReport, ApiError>({
    mutationFn: () => api.post(`/projects/${props.projectId}/scan`),
    onError: (e) => toast.error(e.message),
  });
  const r = scan.data;
  return (
    <div className="grid gap-4">
      <Hint>
        Scans the whole base branch. Package names go to api.osv.dev; source code stays here. The first scan
        downloads the scanners and can take some minutes.
      </Hint>
      <div>
        <Button variant="outline" onClick={() => scan.mutate()} disabled={scan.isPending}>
          {scan.isPending ? 'Scanning…' : r ? 'Scan again' : 'Scan now'}
        </Button>
      </div>
      {r?.problems.map((p) => (
        <p key={p.scan} className="text-sm text-destructive">
          The {p.scan} scan did not run: {p.reason}
        </p>
      ))}
      <AcceptedFindings projectId={props.projectId} />
      {r && !r.findings.length && !r.problems.length && <p className="text-sm">No finding.</p>}
      {!!r?.findings.length && (
        <ul aria-label="Findings" className="grid max-h-80 gap-2 overflow-y-auto">
          {r.findings.map((f) => {
            const key = `${f.scan} ${f.id} ${f.subject}`;
            const isPackage = f.scan === 'dependencies';
            return (
              <li key={key} className="grid gap-2 rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={f.severity === 'critical' || f.severity === 'high' ? 'destructive' : 'secondary'}
                  >
                    {f.severity}
                  </Badge>
                  <span className="font-mono text-xs">{f.id}</span>
                </div>
                <p className="text-muted-foreground">{f.detail}</p>
                <div className="flex items-center justify-end gap-2">
                  {isPackage && (
                    <Input
                      aria-label={`Version of ${f.subject} that fixes ${f.id}`}
                      className="h-8 w-40 text-xs"
                      placeholder="Fixed version, 1.2.3"
                      value={versions[key] ?? ''}
                      onChange={(e) => setVersions((v) => ({ ...v, [key]: e.target.value }))}
                    />
                  )}
                  <Button
                    size="sm"
                    disabled={props.pending || (isPackage && !versions[key]?.trim())}
                    onClick={() =>
                      props.start({
                        workflow: 'security-patch',
                        finding: { scan: f.scan, id: f.id, subject: f.subject },
                        ...(isPackage ? { to: versions[key]!.trim() } : {}),
                      })
                    }
                  >
                    Create patch task
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
