import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, Download, Loader2, Plus, Rocket, Settings2, Trash2, X } from 'lucide-react';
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
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { api, type ApiError } from '@/api';
import { ago } from '@/format';
import type { Deployment, Project, ReadinessCheck, Release } from '@/model';
import { OpenFindings } from './Findings';
import { Choice } from './Quality';
import { save } from './SpecificationDesign';

const RELEASE: Record<Release['state'], [label: string, dot: string]> = {
  PREPARING: ['Preparing', 'bg-status-live animate-pulse'],
  REVIEW_PENDING: ['Awaiting approval', 'bg-status-attention'],
  PUBLISHING: ['Publishing', 'bg-status-live animate-pulse'],
  RELEASED: ['Released', 'bg-status-clear'],
  REJECTED: ['Rejected', 'bg-status-idle'],
  FAILED: ['Failed', 'bg-status-stopped'],
};
const DEPLOYMENT: Record<Deployment['state'], [label: string, dot: string]> = {
  APPROVAL_PENDING: ['Awaiting approval', 'bg-status-attention'],
  DEPLOYING: ['Deploying', 'bg-status-live animate-pulse'],
  HEALTHY: ['Healthy', 'bg-status-clear'],
  ROLLED_BACK: ['Rolled back', 'bg-status-attention'],
  FAILED: ['Failed', 'bg-status-stopped'],
  REJECTED: ['Rejected', 'bg-status-idle'],
};
function State({ value: [label, dot] }: { value: [string, string] }) {
  return (
    <Badge variant="outline" className="gap-1.5 font-normal">
      <span aria-hidden="true" className={cn('size-2 rounded-full', dot)} />
      {label}
    </Badge>
  );
}

const CHECK: Record<ReadinessCheck['status'], [word: string, color: string]> = {
  ok: ['OK', 'text-status-clear'],
  note: ['Note', 'text-muted-foreground'],
  missing: ['Missing', 'text-status-attention'],
  failed: ['Failed', 'text-status-stopped'],
};
const blocks = (cs: ReadinessCheck[]) =>
  cs.some((c) => c.required && (c.status === 'failed' || c.status === 'missing'));

function Readiness({ checks }: { checks: ReadinessCheck[] }) {
  return (
    <dl aria-label="Readiness" className="grid gap-1.5 text-sm">
      {checks.map((c) => (
        <div key={c.check} className="grid grid-cols-[4.5rem_11rem_1fr] gap-x-3">
          <dt className="order-2">{c.check}</dt>
          <dd className={cn('order-1 text-xs leading-5 font-medium', CHECK[c.status][1])}>
            {CHECK[c.status][0]}
          </dd>
          <dd className="order-3 break-words whitespace-pre-line text-muted-foreground">{c.detail}</dd>
        </div>
      ))}
    </dl>
  );
}

function useDo(done: string, after?: () => void) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { method?: 'post' | 'patch'; path: string; body?: object }>({
    mutationFn: ({ method = 'post', path, body = {} }) => api[method](path, body),
    onSuccess: () => {
      toast.success(done);
      void qc.invalidateQueries({ queryKey: ['delivery'] });
      after?.();
    },
    onError: (e) => toast.error(e.message),
  });
}

/** Versions of a project, the evidence for each, and where they run. */
export function ReleasesView({ project }: { project: Project }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [configuring, setConfiguring] = useState(false);
  const releases = useQuery({
    queryKey: ['delivery', project.id, 'releases'],
    queryFn: () => api.get<Release[]>(`/projects/${project.id}/releases`),
  });
  const deployments = useQuery({
    queryKey: ['delivery', project.id, 'deployments'],
    queryFn: () => api.get<Deployment[]>(`/projects/${project.id}/deployments`),
  });
  const create = useDo('Preparing a release');
  const list = [...(releases.data ?? [])].reverse();
  const current = list.find((r) => r.id === selected) ?? list[0];
  const all = deployments.data ?? [];
  const open = list.some((r) => ['PREPARING', 'REVIEW_PENDING', 'PUBLISHING'].includes(r.state));
  return (
    <div className="grid h-full min-h-0 md:grid-cols-[17rem_minmax(0,1fr)]">
      <nav aria-label="Releases" className="flex min-h-0 flex-col border-r">
        <div className="flex items-center justify-between gap-2 border-b p-3">
          <h2 className="text-sm font-medium">Releases</h2>
          <div className="flex gap-1">
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label="Delivery settings"
              title="Delivery settings"
              onClick={() => setConfiguring(true)}
            >
              <Settings2 />
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={open || create.isPending}
              onClick={() => create.mutate({ path: `/projects/${project.id}/releases` })}
            >
              <Plus /> Prepare
            </Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {!list.length && !releases.isLoading && (
            <p className="p-3 text-sm text-muted-foreground">
              Prepare a release to collect what changed, test it once more, and get a changelog, a bill of
              materials and a rollback plan to approve.
            </p>
          )}
          {list.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-current={current?.id === r.id}
              onClick={() => setSelected(r.id)}
              className={cn(
                'grid w-full gap-1 rounded-md px-3 py-2 text-left hover:bg-muted',
                current?.id === r.id && 'bg-muted',
              )}
            >
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <span aria-hidden="true" className={cn('size-1.5 rounded-full', RELEASE[r.state][1])} />
                {RELEASE[r.state][0]}
              </span>
              <span className="text-sm">
                {r.version}
                {project.delivery.environments
                  .filter((e) => runningOn(all, e.name)?.releaseId === r.id)
                  .map((e) => (
                    <Badge key={e.name} variant="outline" className="ml-2 font-normal">
                      {e.name}
                    </Badge>
                  ))}
              </span>
            </button>
          ))}
        </div>
      </nav>
      <section className="min-h-0 overflow-y-auto">
        {current && (
          <ReleasePanel
            key={current.id}
            release={current}
            project={project}
            deployments={all}
            releases={list}
          />
        )}
      </section>
      {configuring && <DeliveryDialog project={project} onClose={() => setConfiguring(false)} />}
    </div>
  );
}

const runningOn = (ds: Deployment[], environment: string) =>
  ds
    .filter((d) => d.environment === environment && d.state === 'HEALTHY')
    .sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? ''))
    .at(-1);

function ReleasePanel(props: {
  release: Release;
  project: Project;
  deployments: Deployment[];
  releases: Release[];
}) {
  const r = props.release;
  const [confirm, setConfirm] = useState(false);
  const [edit, setEdit] = useState<{ version: string; rollback: string } | null>(null);
  const approve = useDo(`${r.version} released`);
  const reject = useDo('Rejected');
  const update = useDo('Saved', () => setEdit(null));
  const request = useDo('Deployment prepared. It needs your approval.');
  const own = props.deployments.filter((d) => d.releaseId === r.id).reverse();
  return (
    <article aria-label={`Release ${r.version}`} className="mx-auto grid max-w-4xl gap-6 p-6">
      <header className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <State value={RELEASE[r.state]} />
          <span className="font-mono">{r.sha.slice(0, 10)}</span>
          <span>
            {r.previousVersion ? `after ${r.previousVersion}` : 'first release'} · {ago(r.createdAt)} ago
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{r.version}</h2>
          <div className="flex gap-2">
            {r.state === 'REVIEW_PENDING' && (
              <>
                <Button
                  size="sm"
                  disabled={blocks(r.readiness) || approve.isPending}
                  onClick={() => setConfirm(true)}
                >
                  <Check /> Release
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEdit({ version: r.version, rollback: r.rollback })}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={reject.isPending}
                  onClick={() => reject.mutate({ path: `/releases/${r.id}/reject` })}
                >
                  <X /> Reject
                </Button>
              </>
            )}
            {r.state === 'PUBLISHING' && (
              <Button
                size="sm"
                variant="outline"
                disabled={approve.isPending}
                onClick={() =>
                  approve.mutate({ path: `/releases/${r.id}/approve`, body: { seen: r.updatedAt } })
                }
              >
                <Check /> Finish publishing
              </Button>
            )}
            {r.state === 'RELEASED' &&
              props.project.delivery.environments.map((e) => (
                <Button
                  key={e.name}
                  size="sm"
                  variant="outline"
                  disabled={request.isPending}
                  onClick={() =>
                    request.mutate({ path: `/releases/${r.id}/deployments`, body: { environment: e.name } })
                  }
                >
                  <Rocket /> Deploy to {e.name}
                </Button>
              ))}
          </div>
        </div>
        {r.state === 'PREPARING' && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Testing and building this commit.
            You can leave this page.
          </p>
        )}
        {r.state === 'PUBLISHING' && !approve.isPending && (
          <p className="text-sm text-muted-foreground">
            Approved by {r.decidedBy}. If this does not finish by itself, publishing was interrupted: finish
            it here.
          </p>
        )}
        {r.reason && <p className="rounded-md border px-3 py-2 text-sm">{r.reason}</p>}
      </header>

      {own.map((d) => (
        <DeploymentCard
          key={d.id}
          deployment={d}
          previous={props.releases.find((x) => x.id === d.previousReleaseId)?.version}
          version={r.version}
        />
      ))}

      {r.state === 'REVIEW_PENDING' && (
        <OpenFindings
          projectId={props.project.id}
          source={{ releaseId: r.id }}
          findings={(r.evidence?.gates ?? []).flatMap((g) => (g.blocking ? (g.findings ?? []) : []))}
          next="Reject this release and prepare it again."
        />
      )}
      {r.readiness.length > 0 && (
        <section className="grid gap-3">
          <h3 className="text-sm font-medium">Readiness</h3>
          <Readiness checks={r.readiness} />
        </section>
      )}
      {r.changelog && (
        <section className="grid gap-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">Changelog</h3>
            <Button size="sm" variant="ghost" onClick={() => save(`changelog-${r.version}.md`, r.changelog)}>
              <Download /> Markdown
            </Button>
          </div>
          <pre className="rounded-md border bg-muted/40 p-4 text-sm whitespace-pre-wrap">{r.changelog}</pre>
        </section>
      )}
      {r.rollback && (
        <section className="grid gap-2">
          <h3 className="text-sm font-medium">Rollback plan</h3>
          <p className="text-sm whitespace-pre-wrap text-muted-foreground">{r.rollback}</p>
        </section>
      )}
      {r.artifacts.length > 0 && (
        <section className="grid gap-2">
          <h3 className="text-sm font-medium">Artifacts</h3>
          <ul className="grid gap-1 text-sm">
            {r.artifacts.map((a) => (
              <li key={a.name} className="flex flex-wrap items-baseline gap-x-3">
                <span>{a.name}</span>
                <span className="text-xs text-muted-foreground">
                  {Math.max(1, Math.round(a.bytes / 1024))} KB
                </span>
                <span className="font-mono text-xs break-all text-muted-foreground">{a.sha256}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Release {r.version}?</AlertDialogTitle>
            <AlertDialogDescription>
              Commit <span className="font-mono">{r.sha.slice(0, 10)}</span> and its artifacts are tagged v
              {r.version}
              {props.project.integration.mode === 'pull-request'
                ? ` and the tag is pushed to ${props.project.integration.remote}`
                : ''}
              . Nothing is deployed yet.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                approve.mutate({ path: `/releases/${r.id}/approve`, body: { seen: r.updatedAt } })
              }
            >
              Release
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {edit && (
        <Dialog open onOpenChange={(o) => !o && setEdit(null)}>
          <DialogContent>
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                update.mutate({ method: 'patch', path: `/releases/${r.id}`, body: edit });
              }}
            >
              <DialogHeader>
                <DialogTitle>Edit the release</DialogTitle>
                <DialogDescription>Proposed because: {r.evidence?.versionReason}.</DialogDescription>
              </DialogHeader>
              <div className="grid gap-2">
                <Label htmlFor="rel-version">Version</Label>
                <Input
                  id="rel-version"
                  required
                  pattern="\d+\.\d+\.\d+"
                  value={edit.version}
                  onChange={(e) => setEdit({ ...edit, version: e.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="rel-rollback">Rollback plan</Label>
                <Textarea
                  id="rel-rollback"
                  required
                  rows={5}
                  value={edit.rollback}
                  onChange={(e) => setEdit({ ...edit, rollback: e.target.value })}
                />
              </div>
              <DialogFooter>
                <Button type="submit" disabled={update.isPending}>
                  Save
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </article>
  );
}

function DeploymentCard({
  deployment: d,
  previous,
  version,
}: {
  deployment: Deployment;
  previous: string | undefined;
  version: string;
}) {
  const approve = useDo(`Deploying ${version}`);
  const reject = useDo('Rejected');
  return (
    <section aria-label={`Deployment to ${d.environment}`} className="grid gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium">{d.environment}</span>
          <State value={DEPLOYMENT[d.state]} />
          <span className="text-xs text-muted-foreground">
            {d.decidedBy ? `decided by ${d.decidedBy}` : `asked for by ${d.requestedBy}`} {ago(d.updatedAt)}{' '}
            ago
          </span>
        </div>
        {d.state === 'APPROVAL_PENDING' && (
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={blocks(d.readiness) || approve.isPending}
              onClick={() => approve.mutate({ path: `/deployments/${d.id}/approve` })}
            >
              Approve and deploy
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={reject.isPending}
              onClick={() => reject.mutate({ path: `/deployments/${d.id}/reject` })}
            >
              Reject
            </Button>
          </div>
        )}
      </div>
      {d.reason && <p className="text-sm">{d.reason}</p>}
      {d.state === 'APPROVAL_PENDING' && (
        <>
          <Readiness checks={d.readiness} />
          <p className="text-xs text-muted-foreground">
            {previous
              ? `If ${version} is not healthy, ${previous} is restored automatically.`
              : `If ${version} is not healthy, it is stopped.`}
          </p>
        </>
      )}
      {d.log && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Log</summary>
          <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-muted/40 p-3 whitespace-pre-wrap">
            {d.log}
          </pre>
        </details>
      )}
    </section>
  );
}

function DeliveryDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const qc = useQueryClient();
  const d = project.delivery;
  const buildText = d.build.join(' ');
  const [build, setBuild] = useState(buildText);
  const [artifacts, setArtifacts] = useState(d.artifacts.join(', '));
  const [envs, setEnvs] = useState(d.environments);
  const [checks, setChecks] = useState(project.integration.requiredChecks.join(', '));
  const words = (s: string, by: RegExp) =>
    s
      .split(by)
      .map((x) => x.trim())
      .filter(Boolean);
  const submit = useMutation<unknown, ApiError>({
    mutationFn: () =>
      api.patch(`/projects/${project.id}`, {
        integration: { ...project.integration, requiredChecks: words(checks, /,/) },
        delivery: {
          build: build === buildText ? d.build : words(build, /\s+/),
          artifacts: words(artifacts, /,/),
          environments: envs,
        },
      }),
    onSuccess: () => {
      toast.success('Delivery settings saved');
      void qc.invalidateQueries();
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const pipeline = useMutation<{ key: string }, ApiError, string>({
    mutationFn: (system) => api.post(`/projects/${project.id}/pipeline`, { system }),
    onSuccess: (t) => {
      toast.success(`${t.key} created. Run it, then review the file like any change.`);
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const set = (i: number, patch: Partial<(typeof envs)[number]>) =>
    setEnvs((es) => es.map((e, j) => (i === j ? { ...e, ...patch } : e)));
  const [system, setSystem] = useState('github-actions');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <form className="grid gap-6" onSubmit={(e) => (e.preventDefault(), submit.mutate())}>
          <DialogHeader>
            <DialogTitle>Delivery settings</DialogTitle>
            <DialogDescription>
              How {project.name} is built, checked on its host, and put on staging.
            </DialogDescription>
          </DialogHeader>
          <section className="grid gap-3">
            <h3 className="text-sm font-medium">Pipeline</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Choice
                label="Pipeline system"
                className="w-40"
                value={system}
                options={[
                  ['github-actions', 'GitHub Actions'],
                  ['jenkins', 'Jenkins'],
                ]}
                onChange={setSystem}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pipeline.isPending}
                onClick={() => pipeline.mutate(system)}
              >
                Propose a pipeline
              </Button>
              <p className="text-xs text-muted-foreground">
                Runs your quality gates. It arrives as a task to review.
              </p>
            </div>
            {project.integration.mode === 'pull-request' && (
              <div className="grid gap-1.5">
                <Label htmlFor="del-checks">Checks a pull request must pass, separated by commas</Label>
                <Input
                  id="del-checks"
                  value={checks}
                  placeholder="quality"
                  onChange={(e) => setChecks(e.target.value)}
                />
              </div>
            )}
            <p
              className={cn(
                'text-xs',
                project.mergedResults.tested ? 'text-muted-foreground' : 'text-status-stopped',
              )}
            >
              Now: {project.mergedResults.detail}.
            </p>
          </section>
          <section className="grid gap-3">
            <h3 className="text-sm font-medium">Build</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="del-build">Command</Label>
                <Input
                  id="del-build"
                  className="font-mono text-xs"
                  placeholder="npm run build"
                  value={build}
                  onChange={(e) => setBuild(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="del-artifacts">Artifacts, separated by commas</Label>
                <Input
                  id="del-artifacts"
                  className="font-mono text-xs"
                  placeholder="dist"
                  value={artifacts}
                  onChange={(e) => setArtifacts(e.target.value)}
                />
              </div>
            </div>
          </section>
          <section className="grid gap-3">
            <div>
              <h3 className="text-sm font-medium">Staging environments</h3>
              <p className="text-xs text-muted-foreground">
                Deployed with Docker Compose after your approval. Production is not supported on purpose.
              </p>
            </div>
            {envs.map((e, i) => (
              <fieldset
                key={i}
                aria-label={`Environment ${i + 1}`}
                className="grid gap-3 rounded-md border p-3 sm:grid-cols-2"
              >
                {(
                  [
                    ['name', 'Name', 'staging', true],
                    ['composeFile', 'Compose file', 'compose.yml', true],
                    ['healthUrl', 'Health address', 'http://127.0.0.1:8080/health', true],
                    ['dockerContext', 'Docker context (empty: this machine)', '', false],
                    ['envFile', 'Env file on this machine (never read by the factory)', '', false],
                  ] as const
                ).map(([k, label, placeholder, required]) => (
                  <div key={k} className="grid gap-1.5">
                    <Label htmlFor={`env-${i}-${k}`} className="text-xs font-normal">
                      {label}
                    </Label>
                    <Input
                      id={`env-${i}-${k}`}
                      className="h-8 text-xs"
                      required={required}
                      placeholder={placeholder}
                      value={e[k]}
                      onChange={(x) => set(i, { [k]: x.target.value })}
                    />
                  </div>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="self-end justify-self-end"
                  onClick={() => setEnvs((es) => es.filter((_, j) => j !== i))}
                >
                  <Trash2 /> Remove
                </Button>
              </fieldset>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="justify-self-start"
              onClick={() =>
                setEnvs((es) => [
                  ...es,
                  {
                    name: es.length ? '' : 'staging',
                    kind: 'compose',
                    composeFile: 'compose.yml',
                    healthUrl: '',
                    healthTimeoutMs: 120_000,
                    dockerContext: '',
                    envFile: '',
                  },
                ])
              }
            >
              <Plus /> Add environment
            </Button>
          </section>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={submit.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
