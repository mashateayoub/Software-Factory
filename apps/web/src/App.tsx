import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  Cpu,
  Factory,
  FileText,
  FileUp,
  Moon,
  MoreHorizontal,
  Plus,
  Settings,
  ShieldCheck,
  Sun,
  Archive,
  FolderPlus,
  Wrench,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { ApiError, api, session } from './api';
import { tokens, usd } from './format';
import type { Approval, FactoryEvent, Project, Task } from './model';
import { useEventStream, type StreamStatus } from './stream';
import { Activity } from './features/Activity';
import { Approvals } from './features/Approvals';
import { Board } from './features/Board';
import { ImportGraphDialog, NewTaskDialog, SettingsDialog } from './features/dialogs';
import { ModelSettingsDialog } from './features/ModelSettings';
import { PromptsDialog } from './features/Prompts';
import { QualityDialog } from './features/Quality';
import { AddProjectDialog } from './features/AddProject';
import { MaintenanceDialog } from './features/Maintenance';

// Views that are not on screen at first load are fetched when first shown.
const DependencyGraph = lazy(() =>
  import('./features/DependencyGraph').then((m) => ({ default: m.DependencyGraph })),
);
const ReleasesView = lazy(() => import('./features/Releases').then((m) => ({ default: m.ReleasesView })));
const Knowledge = lazy(() => import('./features/Knowledge').then((m) => ({ default: m.Knowledge })));
const Metrics = lazy(() => import('./features/Metrics').then((m) => ({ default: m.Metrics })));
const Benchmarks = lazy(() => import('./features/Benchmarks').then((m) => ({ default: m.Benchmarks })));
const Improvements = lazy(() => import('./features/Improvements').then((m) => ({ default: m.Improvements })));
const Specifications = lazy(() =>
  import('./features/Specifications').then((m) => ({ default: m.Specifications })),
);
const TaskSheet = lazy(() => import('./features/TaskSheet').then((m) => ({ default: m.TaskSheet })));

const PROJECT_KEY = 'factory.project';
const VIEW_KEY = 'factory.view';
type View =
  'board' | 'graph' | 'specs' | 'knowledge' | 'releases' | 'metrics' | 'benchmarks' | 'improvements';
const taskFromHash = () => /^#task\/([\w-]+)$/.exec(location.hash)?.[1] ?? null;

function useTheme() {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('factory.theme');
    return saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  });
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('factory.theme', dark ? 'dark' : 'light');
  }, [dark]);
  return [dark, setDark] as const;
}

/**
 * Load again what is shown. A first load that is still under way is not repeated by the query client, and
 * its answer may be from before the change: then once more when it is there.
 */
async function refresh(qc: QueryClient, queryKey?: unknown[]) {
  const filter = queryKey ? { queryKey } : {};
  const loading = qc
    .getQueryCache()
    .findAll({ ...filter, fetchStatus: 'fetching' })
    .some((q) => q.state.data === undefined);
  await qc.invalidateQueries(filter);
  if (loading) await qc.invalidateQueries(filter);
}

export function App() {
  const qc = useQueryClient();
  const [dark, setDark] = useTheme();
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => api.get<Project[]>('/projects') });
  const [projectId, setProjectId] = useState<string | null>(localStorage.getItem(PROJECT_KEY));
  const [taskId, setTaskId] = useState<string | null>(taskFromHash());
  const [events, setEvents] = useState<FactoryEvent[]>([]);
  const [view, setView] = useState<View>(
    (['board', 'graph', 'specs', 'knowledge', 'releases', 'metrics', 'benchmarks', 'improvements'].includes(
      localStorage.getItem(VIEW_KEY) ?? '',
    )
      ? localStorage.getItem(VIEW_KEY)
      : 'board') as View,
  );
  const [dialog, setDialog] = useState<
    'new' | 'import' | 'settings' | 'models' | 'prompts' | 'quality' | 'maintain' | 'add-project' | null
  >(null);

  const list = useMemo(() => (projects.data ?? []).filter((p) => !p.archivedAt).reverse(), [projects.data]);
  const archived = (projects.data ?? []).filter((p) => p.archivedAt);
  const archive = useMutation<Project, ApiError, string>({
    mutationFn: (id) => api.post(`/projects/${id}/archive`, { archived: true }),
    onSuccess: (p) => {
      toast.success(`${p.name} archived. Bring it back under “Add a project”.`);
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const project = list.find((p) => p.id === projectId) ?? list[0] ?? null;
  const pid = project?.id ?? null;
  useEffect(() => {
    if (pid) localStorage.setItem(PROJECT_KEY, pid);
  }, [pid]);
  useEffect(() => {
    const onHash = () => setTaskId(taskFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const openTask = useCallback((id: string | null) => {
    history.replaceState(null, '', id ? `#task/${id}` : location.pathname);
    setTaskId(id);
  }, []);

  const tasks = useQuery({
    queryKey: ['tasks', pid],
    queryFn: () => api.get<Task[]>(`/tasks?projectId=${pid}`),
    enabled: !!pid,
  });
  const approvals = useQuery({
    queryKey: ['approvals'],
    queryFn: () => api.get<Approval[]>('/approvals?status=pending'),
  });
  const usage = useQuery({
    queryKey: ['usage', pid],
    queryFn: () =>
      api.get<{ budget: Project['budget']; usage: { costUsd: number; tokens: number } }>(
        `/projects/${pid}/usage`,
      ),
    enabled: !!pid,
  });
  const audit = useQuery({
    queryKey: ['audit', pid],
    queryFn: () => api.get<FactoryEvent[]>(`/audit?projectId=${pid}&limit=60`),
    enabled: !!pid,
  });
  useEffect(() => setEvents([...(audit.data ?? [])].reverse()), [audit.data]);

  const stream = useEventStream(pid, (e) => {
    setEvents((prev) => (prev.some((x) => x.id === e.id) ? prev : [e, ...prev].slice(0, 300)));
    if (e.type === 'agent.event') return; // shown live; no refetch for high-frequency events
    void refresh(qc, ['tasks', pid]);
    void refresh(qc, ['approvals']);
    void refresh(qc, ['usage', pid]);
    if (e.type === 'task.transitioned') void refresh(qc, ['metrics']);
    if (/^(?:release|deployment|project)\./.test(e.type)) void refresh(qc, ['delivery', pid]);
    if (e.workflowId && e.type.startsWith('specification.')) {
      void refresh(qc, ['specs', pid]);
      void refresh(qc, ['spec', e.workflowId]);
      // Decisions become active knowledge when the approval's tasks are created, after the transition.
      if (e.type === 'specification.transitioned' || e.type === 'specification.tasks.created')
        void refresh(qc, ['knowledge']);
    }
    if (e.taskId) {
      void refresh(qc, ['task', e.taskId]);
      void refresh(qc, ['diff', e.taskId]);
    }
  });

  // What happened before the connection was there, or while it was down, was never announced.
  useEffect(() => {
    if (stream === 'live') void refresh(qc);
  }, [stream, qc]);

  const byId = useMemo(() => new Map((tasks.data ?? []).map((t) => [t.id, t])), [tasks.data]);
  const pending = (approvals.data ?? []).filter((a) => a.projectId === pid);
  if ([projects.error, tasks.error].some((e) => e instanceof ApiError && e.needsToken)) return <TokenGate />;

  return (
    <div className="flex h-screen flex-col">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-b px-4 py-2">
        <div className="flex items-center gap-2 font-semibold">
          <Factory className="size-5" aria-hidden="true" />
          <span>Software Factory</span>
        </div>
        <Separator orientation="vertical" className="mx-1 h-6! max-sm:hidden" />
        <Select value={pid ?? undefined} onValueChange={setProjectId}>
          <SelectTrigger className="w-56" aria-label="Project">
            <SelectValue placeholder="Select a project" />
          </SelectTrigger>
          <SelectContent>
            {list.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Tabs
          value={view}
          onValueChange={(v) => {
            localStorage.setItem(VIEW_KEY, v);
            setView(v as View);
          }}
        >
          <TabsList className="h-auto max-w-full flex-wrap justify-start">
            <TabsTrigger value="board" aria-controls="view">
              Board
            </TabsTrigger>
            <TabsTrigger value="graph" aria-controls="view">
              Dependencies
            </TabsTrigger>
            <TabsTrigger value="specs" aria-controls="view">
              Specifications
            </TabsTrigger>
            <TabsTrigger value="knowledge" aria-controls="view">
              Knowledge
            </TabsTrigger>
            <TabsTrigger value="releases" aria-controls="view">
              Releases
            </TabsTrigger>
            <TabsTrigger value="metrics" aria-controls="view">
              Metrics
            </TabsTrigger>
            <TabsTrigger value="benchmarks" aria-controls="view">
              Benchmarks
            </TabsTrigger>
            <TabsTrigger value="improvements" aria-controls="view">
              Improvements
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
          <BudgetUsage data={usage.data} />
          <LiveStatus status={stream} />
          <Button size="sm" onClick={() => setDialog('new')} disabled={!pid}>
            <Plus /> New task
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" aria-label="More actions">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setDialog('add-project')}>
                <FolderPlus /> Add a project
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!pid} onSelect={() => setDialog('maintain')}>
                <Wrench /> Maintain
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!pid} onSelect={() => setDialog('import')}>
                <FileUp /> Import task graph
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!project} onSelect={() => setDialog('settings')}>
                <Settings /> Project settings
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!project} onSelect={() => setDialog('quality')}>
                <ShieldCheck /> Quality policy
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!pid || archive.isPending}
                onSelect={() => pid && archive.mutate(pid)}
              >
                <Archive /> Archive project
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setDialog('models')}>
                <Cpu /> Models and effort
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog('prompts')}>
                <FileText /> Prompts
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setDark(!dark)}>
                {dark ? <Sun /> : <Moon />} {dark ? 'Light' : 'Dark'} theme
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div
        className={cn(
          'grid min-h-0 flex-1',
          // Metrics and benchmarks are read on their own and use the whole width, also on a phone.
          view === 'metrics' || view === 'benchmarks' || view === 'improvements'
            ? 'grid-cols-[minmax(0,1fr)]'
            : 'grid-cols-[minmax(0,1fr)_320px]',
        )}
      >
        <main id="view" className="min-h-0 overflow-hidden">
          {view === 'benchmarks' ? (
            // Evaluation runs belong to no project.
            <Suspense fallback={null}>
              <Benchmarks />
            </Suspense>
          ) : projects.isLoading ? null : !project ? (
            <EmptyState />
          ) : view === 'board' ? (
            <Board tasks={tasks.data ?? []} selected={taskId} onSelect={openTask} />
          ) : view === 'graph' ? (
            <Suspense fallback={null}>
              <DependencyGraph tasks={tasks.data ?? []} selected={taskId} onSelect={openTask} />
            </Suspense>
          ) : view === 'specs' ? (
            <Suspense fallback={null}>
              <Specifications projectId={project.id} onOpenTask={openTask} />
            </Suspense>
          ) : view === 'metrics' ? (
            <Suspense fallback={null}>
              <Metrics key={project.id} projects={list} projectId={project.id} onOpenTask={openTask} />
            </Suspense>
          ) : view === 'improvements' ? (
            <Suspense fallback={null}>
              <Improvements key={project.id} projectId={project.id} onOpenTask={openTask} />
            </Suspense>
          ) : view === 'releases' ? (
            <Suspense fallback={null}>
              <ReleasesView key={project.id} project={project} />
            </Suspense>
          ) : (
            <Suspense fallback={null}>
              <Knowledge key={project.id} projectId={project.id} onOpenTask={openTask} />
            </Suspense>
          )}
        </main>
        <aside
          className={cn(
            'min-h-0 border-l bg-muted/20',
            (view === 'metrics' || view === 'benchmarks' || view === 'improvements') && 'hidden',
          )}
        >
          <ScrollArea className="h-full">
            <div className="grid gap-6 p-4">
              <Approvals approvals={pending} tasks={byId} onOpenTask={openTask} />
              <Separator />
              <Activity events={events} tasks={byId} onOpenTask={openTask} />
            </div>
          </ScrollArea>
        </aside>
      </div>

      <Suspense fallback={null}>
        <TaskSheet taskId={taskId} tasks={byId} events={events} onClose={() => openTask(null)} />
      </Suspense>
      {pid && (
        <NewTaskDialog
          open={dialog === 'new'}
          onOpenChange={(o) => setDialog(o ? 'new' : null)}
          projectId={pid}
          onCreated={(t) => openTask(t.id)}
        />
      )}
      {pid && (
        <ImportGraphDialog
          open={dialog === 'import'}
          onOpenChange={(o) => setDialog(o ? 'import' : null)}
          projectId={pid}
        />
      )}
      {project && (
        <SettingsDialog
          open={dialog === 'settings'}
          onOpenChange={(o) => setDialog(o ? 'settings' : null)}
          project={project}
        />
      )}
      {project && dialog === 'quality' && (
        <QualityDialog project={project} onOpenChange={(o) => setDialog(o ? 'quality' : null)} />
      )}
      {pid && dialog === 'maintain' && (
        <MaintenanceDialog
          projectId={pid}
          onClose={() => setDialog(null)}
          onCreated={(t) => openTask(t.id)}
        />
      )}
      {dialog === 'add-project' && (
        <AddProjectDialog
          archived={archived}
          onClose={() => setDialog(null)}
          onCreated={(p) => setProjectId(p.id)}
        />
      )}
      <PromptsDialog open={dialog === 'prompts'} onOpenChange={(o) => setDialog(o ? 'prompts' : null)} />
      <ModelSettingsDialog open={dialog === 'models'} onOpenChange={(o) => setDialog(o ? 'models' : null)} />
      <Toaster theme={dark ? 'dark' : 'light'} position="bottom-left" richColors />
    </div>
  );
}

function LiveStatus({ status }: { status: StreamStatus }) {
  const label = status === 'live' ? 'Live' : status === 'connecting' ? 'Connecting' : 'Offline';
  return (
    <Badge variant="outline" className="gap-1.5 font-normal" aria-label={`Event stream: ${label}`}>
      <span
        className={cn(
          'size-2 rounded-full',
          status === 'live' ? 'bg-status-clear' : status === 'down' ? 'bg-status-stopped' : 'bg-status-idle',
        )}
      />
      {label}
    </Badge>
  );
}

function BudgetUsage(props: {
  data: { budget: Project['budget']; usage: { costUsd: number; tokens: number } } | undefined;
}) {
  if (!props.data) return null;
  const { budget, usage } = props.data;
  const parts = [
    budget.usd !== undefined ? `${usd(usage.costUsd)} of ${usd(budget.usd)}` : usd(usage.costUsd),
    budget.tokens !== undefined
      ? `${tokens(usage.tokens)} of ${tokens(budget.tokens)} tokens`
      : `${tokens(usage.tokens)} tokens`,
  ];
  const hot =
    (budget.usd && usage.costUsd / budget.usd >= 0.9) ||
    (budget.tokens && usage.tokens / budget.tokens >= 0.9);
  return (
    <p
      role="group"
      aria-label="Budget usage"
      className={cn('text-xs text-muted-foreground tabular-nums', hot && 'text-status-stopped')}
    >
      {parts.join(' · ')}
    </p>
  );
}

function EmptyState() {
  return (
    <div className="grid h-full place-items-center p-6">
      <Card className="max-w-lg">
        <CardHeader>
          <CardTitle>No projects yet</CardTitle>
          <CardDescription>Create a project with the CLI, then manage its tasks here.</CardDescription>
        </CardHeader>
        <CardContent>
          <pre className="rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
            factory project create --name demo --repo /abs/path/to/repo --gate 'D:unit:npm test'
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}

function TokenGate() {
  const [token, setToken] = useState('');
  return (
    <div className="grid h-screen place-items-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Software Factory</CardTitle>
          <CardDescription>
            This instance requires an API token. It is kept for this browser tab only.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              session.setToken(token);
              location.reload();
            }}
          >
            <Input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              aria-label="API token"
              autoFocus
            />
            <Button type="submit">Continue</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
