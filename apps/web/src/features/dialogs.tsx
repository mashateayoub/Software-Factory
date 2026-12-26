import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { api, session, type ApiError } from '@/api';
import { Services } from './Services';
import { PLANNING_MODES, type Project, type ScannerSetting, type Task } from '@/model';

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void };
export const lines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export function Field(props: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={props.id}>{props.label}</Label>
      {props.children}
      {props.hint && <p className="text-xs text-muted-foreground">{props.hint}</p>}
    </div>
  );
}

function Choice(props: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<[string, string]>;
}) {
  return (
    <Field id={props.id} label={props.label}>
      <Select value={props.value} onValueChange={props.onChange}>
        <SelectTrigger id={props.id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {props.options.map(([v, l]) => (
            <SelectItem key={v} value={v}>
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

const AGENTS: Array<[string, string]> = [
  ['routed', 'Routed automatically'],
  ['codex', 'Codex'],
  ['claude-code', 'Claude Code'],
  ['mock', 'Mock (testing)'],
];

export function NewTaskDialog(props: DialogProps & { projectId: string; onCreated: (t: Task) => void }) {
  const qc = useQueryClient();
  const empty = {
    title: '',
    objective: '',
    criteria: '',
    scope: '',
    implementer: 'routed',
    reviewer: 'routed',
    planning: 'auto',
    risk: 'auto',
  };
  const [f, setF] = useState(empty);
  const set = (k: keyof typeof empty) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const create = useMutation<Task, ApiError>({
    mutationFn: () =>
      api.post<Task>('/tasks', {
        projectId: props.projectId,
        title: f.title,
        objective: f.objective,
        acceptanceCriteria: lines(f.criteria),
        allowedPaths: lines(f.scope),
        planning: f.planning,
        ...(f.implementer !== 'routed' ? { implementerProvider: f.implementer } : {}),
        ...(f.reviewer !== 'routed' ? { reviewerProvider: f.reviewer } : {}),
        ...(f.risk !== 'auto' ? { risk: f.risk } : {}),
      }),
    onSuccess: (t) => {
      toast.success(`${t.key} created`);
      void qc.invalidateQueries();
      setF(empty);
      props.onOpenChange(false);
      props.onCreated(t);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), create.mutate())}>
          <DialogHeader>
            <DialogTitle>New task</DialogTitle>
            <DialogDescription>
              An objective, acceptance criteria and a file scope are required.
            </DialogDescription>
          </DialogHeader>
          <Field id="nt-title" label="Title">
            <Input
              id="nt-title"
              value={f.title}
              onChange={(e) => set('title')(e.target.value)}
              required
              maxLength={200}
            />
          </Field>
          <Field id="nt-objective" label="Objective">
            <Textarea
              id="nt-objective"
              value={f.objective}
              onChange={(e) => set('objective')(e.target.value)}
              required
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="nt-criteria" label="Acceptance criteria" hint="One per line">
              <Textarea
                id="nt-criteria"
                value={f.criteria}
                onChange={(e) => set('criteria')(e.target.value)}
                required
                rows={4}
              />
            </Field>
            <Field id="nt-scope" label="File scope" hint="Glob patterns, one per line">
              <Textarea
                id="nt-scope"
                className="font-mono text-xs"
                value={f.scope}
                onChange={(e) => set('scope')(e.target.value)}
                required
                rows={4}
                placeholder={'src/**\ntest/**'}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-4">
            <Choice
              id="nt-impl"
              label="Implementer"
              value={f.implementer}
              onChange={set('implementer')}
              options={AGENTS}
            />
            <Choice
              id="nt-rev"
              label="Reviewer"
              value={f.reviewer}
              onChange={set('reviewer')}
              options={AGENTS}
            />
            <Choice
              id="nt-plan"
              label="Planning"
              value={f.planning}
              onChange={set('planning')}
              options={PLANNING_MODES}
            />
            <Choice
              id="nt-risk"
              label="Risk"
              value={f.risk}
              onChange={set('risk')}
              options={[
                ['auto', 'Classify'],
                ['low', 'Low'],
                ['medium', 'Medium'],
                ['high', 'High'],
                ['critical', 'Critical'],
              ]}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              Create task
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const EXAMPLE =
  '{\n  "tasks": [\n    { "ref": "core", "title": "Core", "objective": "…", "acceptanceCriteria": ["…"], "allowedPaths": ["src/core/**"] },\n    { "ref": "api", "title": "API", "objective": "…", "acceptanceCriteria": ["…"], "allowedPaths": ["src/api/**"], "dependsOn": ["core"] }\n  ]\n}';

export function ImportGraphDialog(props: DialogProps & { projectId: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = useMutation<Array<{ ref: string; task: Task }>, ApiError, unknown>({
    mutationFn: (body) => api.post(`/projects/${props.projectId}/task-graph`, body),
    onSuccess: (created) => {
      toast.success(`${created.length} tasks created`);
      void qc.invalidateQueries();
    },
    onError: (e) => setError(e.message),
  });
  const submit = () => {
    setError(null);
    run.reset();
    try {
      run.mutate(JSON.parse(text) as unknown);
    } catch (e) {
      setError(`Not valid JSON: ${(e as Error).message}`);
    }
  };
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <form className="grid gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <DialogHeader>
            <DialogTitle>Import task graph</DialogTitle>
            <DialogDescription>
              Each task has a <code className="font-mono">ref</code>;{' '}
              <code className="font-mono">dependsOn</code> lists refs or existing task ids. Nothing is created
              unless the whole graph is valid.
            </DialogDescription>
          </DialogHeader>
          <Field id="ig-json" label="Graph JSON">
            <Textarea
              id="ig-json"
              className="font-mono text-xs"
              rows={10}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={EXAMPLE}
              required
            />
          </Field>
          <Field id="ig-file" label="Or load a file">
            <Input
              id="ig-file"
              type="file"
              accept="application/json,.json"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) setText(await file.text());
              }}
            />
          </Field>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {run.data && (
            <Table aria-label="Created tasks">
              <TableHeader>
                <TableRow>
                  <TableHead>Ref</TableHead>
                  <TableHead>Key</TableHead>
                  <TableHead>State</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {run.data.map((c) => (
                  <TableRow key={c.ref}>
                    <TableCell>{c.ref}</TableCell>
                    <TableCell className="font-mono">{c.task.key}</TableCell>
                    <TableCell className="capitalize">{c.task.state.toLowerCase()}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
              Done
            </Button>
            <Button type="submit" disabled={run.isPending || !text.trim()}>
              Create tasks
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const SCAN_MODES: Array<[ScannerSetting['mode'], string]> = [
  ['off', 'Off'],
  ['warn', 'Warn'],
  ['block', 'Block'],
];
const SCAN_SEVERITIES: ScannerSetting['minSeverity'][] = ['low', 'medium', 'high', 'critical'];

function ScannerField(props: {
  id: string;
  label: string;
  hint: string;
  value: ScannerSetting;
  onChange: (v: ScannerSetting) => void;
}) {
  const { value } = props;
  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:gap-4">
      <div className="grid content-start gap-1">
        <p className="text-sm leading-none font-medium">{props.label}</p>
        <p id={`${props.id}-hint`} className="text-xs text-muted-foreground">
          {props.hint} Only new problems count.
        </p>
      </div>
      <div className="flex gap-2">
        <Select
          value={value.mode}
          onValueChange={(mode) => props.onChange({ ...value, mode: mode as ScannerSetting['mode'] })}
        >
          <SelectTrigger
            aria-label={props.label}
            aria-describedby={`${props.id}-hint`}
            className="h-8 w-20 text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SCAN_MODES.map(([mode, label]) => (
              <SelectItem key={mode} value={mode}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={value.minSeverity}
          disabled={value.mode === 'off'}
          onValueChange={(s) => props.onChange({ ...value, minSeverity: s as ScannerSetting['minSeverity'] })}
        >
          <SelectTrigger aria-label={`${props.label} minimum severity`} className="h-8 w-36 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SCAN_SEVERITIES.map((s) => (
              <SelectItem key={s} value={s}>
                {s === 'critical' ? 'critical' : `${s} and up`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

export function SettingsDialog(props: DialogProps & { project: Project }) {
  const qc = useQueryClient();
  const p = props.project;
  const initial = () => ({
    autoRun: p.scheduling.autoRun,
    usd: p.budget.usd !== undefined ? String(p.budget.usd) : '',
    tokens: p.budget.tokens !== undefined ? String(p.budget.tokens) : '',
    actor: session.actor(),
    isolated: p.sandbox.mode === 'container',
    setup: p.sandbox.setup?.join(' ') ?? '',
    services: p.sandbox.services ?? [],
    scanners: p.scanners,
  });
  const [f, setF] = useState(initial);
  // Re-sync the form each time the dialog opens.
  useEffect(() => {
    if (props.open) setF(initial());
  }, [props.open]); // initial() reads the latest project on purpose
  const save = useMutation<Project, ApiError>({
    mutationFn: () => {
      session.setActor(f.actor);
      return api.patch<Project>(`/projects/${p.id}`, {
        scheduling: { autoRun: f.autoRun },
        sandbox: {
          ...p.sandbox,
          mode: f.isolated ? 'container' : 'host',
          setup: f.setup.trim() ? f.setup.trim().split(/\s+/) : undefined,
          services: f.services,
        },
        scanners: f.scanners,
        budget: {
          ...(f.usd.trim() ? { usd: Number(f.usd) } : {}),
          ...(f.tokens.trim() ? { tokens: Math.round(Number(f.tokens)) } : {}),
        },
      });
    },
    onSuccess: () => {
      toast.success('Settings saved');
      void qc.invalidateQueries();
      props.onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <form className="grid gap-5" onSubmit={(e) => (e.preventDefault(), save.mutate())}>
          <DialogHeader>
            <DialogTitle>Project settings</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {p.repositoryPath} · {p.defaultBranch} · {p.integration.mode}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <Label htmlFor="st-autorun">Auto-run</Label>
              <p className="text-xs text-muted-foreground">
                Start ready tasks automatically, including tasks unblocked by a merge.
              </p>
            </div>
            <Switch
              id="st-autorun"
              checked={f.autoRun}
              onCheckedChange={(v) => setF((s) => ({ ...s, autoRun: v }))}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="st-usd" label="Budget (USD)" hint="Leave empty for no limit">
              <Input
                id="st-usd"
                type="number"
                min="0.01"
                step="0.01"
                value={f.usd}
                onChange={(e) => setF((s) => ({ ...s, usd: e.target.value }))}
              />
            </Field>
            <Field id="st-tokens" label="Budget (tokens)" hint="Leave empty for no limit">
              <Input
                id="st-tokens"
                type="number"
                min="1"
                step="1"
                value={f.tokens}
                onChange={(e) => setF((s) => ({ ...s, tokens: e.target.value }))}
              />
            </Field>
          </div>
          <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <Label htmlFor="st-isolated">Run quality gates in an isolated container</Label>
              <p className="text-xs text-muted-foreground">
                Tests run in <span className="font-mono">{p.sandbox.image}</span> with no network and a
                read-only copy of the code. Turning this off runs agent-written code directly on this machine.
              </p>
            </div>
            <Switch
              id="st-isolated"
              checked={f.isolated}
              onCheckedChange={(v) => setF((s) => ({ ...s, isolated: v }))}
            />
          </div>
          {f.isolated && (
            <Field
              id="st-setup"
              label="Setup command"
              hint="Runs with network before the gates, e.g. npm ci. The network is removed afterwards."
            >
              <Input
                id="st-setup"
                className="font-mono text-xs"
                value={f.setup}
                onChange={(e) => setF((s) => ({ ...s, setup: e.target.value }))}
              />
            </Field>
          )}
          {(f.isolated || f.services.length > 0) && (
            <Services value={f.services} onChange={(services) => setF((s) => ({ ...s, services }))} />
          )}
          <ScannerField
            id="st-scan-deps"
            label="Dependency scan"
            hint="Known vulnerabilities in changed lockfiles. Sends package names and versions to api.osv.dev."
            value={f.scanners.dependencies}
            onChange={(v) => setF((s) => ({ ...s, scanners: { ...s.scanners, dependencies: v } }))}
          />
          <ScannerField
            id="st-scan-code"
            label="Code scan"
            hint="Unsafe patterns in changed files (Semgrep). The scanner has no network access."
            value={f.scanners.staticAnalysis}
            onChange={(v) => setF((s) => ({ ...s, scanners: { ...s.scanners, staticAnalysis: v } }))}
          />
          <ScannerField
            id="st-scan-infra"
            label="Infrastructure scan"
            hint="Unsafe container, Kubernetes and Terraform settings, and vulnerable images."
            value={f.scanners.infrastructure}
            onChange={(v) =>
              setF((s) => ({
                ...s,
                scanners: { ...s.scanners, infrastructure: { ...s.scanners.infrastructure, ...v } },
              }))
            }
          />
          {f.scanners.infrastructure.mode !== 'off' && (
            <div className="flex items-start justify-between gap-4">
              <div className="grid gap-1">
                <Label htmlFor="st-build-images">Build images and scan the result</Label>
                <p id="st-build-images-hint" className="text-xs text-muted-foreground">
                  Finds what is really in the image, and nothing that is only used to build it. It runs the
                  Dockerfile an agent wrote, with a network, before you approve the change.
                </p>
              </div>
              <Switch
                id="st-build-images"
                aria-describedby="st-build-images-hint"
                checked={f.scanners.infrastructure.buildImages ?? false}
                onCheckedChange={(buildImages) =>
                  setF((s) => ({
                    ...s,
                    scanners: {
                      ...s.scanners,
                      infrastructure: { ...s.scanners.infrastructure, buildImages },
                    },
                  }))
                }
              />
            </div>
          )}
          <Field
            id="st-actor"
            label="Your name"
            hint="Recorded in the audit trail for your actions in this browser"
          >
            <Input
              id="st-actor"
              value={f.actor}
              onChange={(e) => setF((s) => ({ ...s, actor: e.target.value }))}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
