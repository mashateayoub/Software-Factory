import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, session } from './api';
import { tokens, usd } from './format';
import type { Approval, FactoryEvent, Project, Task } from './model';
import { useEventStream } from './stream';
import { Interlocking } from './ui/Interlocking';
import { ImportGraph } from './ui/ImportGraph';
import { LineBoard } from './ui/LineBoard';
import { NetworkMap } from './ui/NetworkMap';
import { ProjectSettings } from './ui/ProjectSettings';
import { NewTask } from './ui/NewTask';
import { SignalLog } from './ui/SignalLog';
import { TaskDrawer } from './ui/TaskDrawer';

const PROJECT_KEY = 'factory.project';
const VIEW_KEY = 'factory.view';
type View = 'line' | 'network';
const taskFromHash = () => /^#task\/([\w-]+)$/.exec(location.hash)?.[1] ?? null;

export function App() {
  const qc = useQueryClient();
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => api.get<Project[]>('/projects') });
  const [projectId, setProjectId] = useState<string | null>(localStorage.getItem(PROJECT_KEY));
  const [taskId, setTaskId] = useState<string | null>(taskFromHash());
  const [events, setEvents] = useState<FactoryEvent[]>([]);
  const [view, setView] = useState<View>(localStorage.getItem(VIEW_KEY) === 'network' ? 'network' : 'line');
  const chooseView = (v: View) => {
    localStorage.setItem(VIEW_KEY, v);
    setView(v);
  };

  // Default to the most recently created project; remember the choice.
  const list = useMemo(() => [...(projects.data ?? [])].reverse(), [projects.data]);
  const project = list.find((p) => p.id === projectId) ?? list[0] ?? null;
  useEffect(() => {
    if (project) localStorage.setItem(PROJECT_KEY, project.id);
  }, [project]);
  useEffect(() => {
    const onHash = () => setTaskId(taskFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const openTask = useCallback((id: string | null) => {
    location.hash = id ? `task/${id}` : '';
    setTaskId(id);
  }, []);

  const pid = project?.id ?? null;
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
      api.get<{ budget: Project['budget']; usage: { costUsd: number; tokens: number; executions: number } }>(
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
    if (e.type === 'agent.event') return; // high frequency: shown live, no refetch
    void qc.invalidateQueries({ queryKey: ['tasks', pid] });
    void qc.invalidateQueries({ queryKey: ['approvals'] });
    void qc.invalidateQueries({ queryKey: ['usage', pid] });
    if (e.taskId) {
      void qc.invalidateQueries({ queryKey: ['task', e.taskId] });
      void qc.invalidateQueries({ queryKey: ['diff', e.taskId] });
    }
  });

  const byId = useMemo(() => new Map((tasks.data ?? []).map((t) => [t.id, t])), [tasks.data]);
  const pending = (approvals.data ?? []).filter((a) => a.projectId === pid);
  const authError = [projects.error, tasks.error].find((e) => e instanceof ApiError && e.needsToken);

  if (authError) return <TokenGate />;
  return (
    <div className="shell">
      <header className="masthead">
        <p className="wordmark">
          <span className="wordmark__main">Software Factory</span>
          <span className="wordmark__sub">signal box</span>
        </p>
        <label className="masthead__project">
          <span className="sr-only">Project</span>
          <select value={project?.id ?? ''} onChange={(e) => setProjectId(e.target.value)}>
            {list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {project && (
          <p className="masthead__meta mono">
            {project.defaultBranch} · {project.integration.mode}
            {project.scheduling.autoRun ? ' · auto-run' : ''}
          </p>
        )}
        <div className="switch" role="group" aria-label="View">
          {(['line', 'network'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              className="switch__opt"
              onClick={() => chooseView(v)}
            >
              {v}
            </button>
          ))}
        </div>
        <Gauge data={usage.data} />
        <p className={`feed-lamp feed-lamp--${stream}`} title={`event stream ${stream}`}>
          <span className="lamp" aria-hidden="true" />{' '}
          {stream === 'live' ? 'live' : stream === 'connecting' ? 'linking' : 'no signal'}
        </p>
        {pid && <NewTask projectId={pid} onCreated={(t) => openTask(t.id)} />}
        {pid && <ImportGraph projectId={pid} />}
        {project && <ProjectSettings project={project} />}
        <Operator />
      </header>

      <main className="floor">
        {projects.isLoading ? (
          <p className="muted pad">Connecting to the factory…</p>
        ) : !project ? (
          <Empty />
        ) : view === 'line' ? (
          <LineBoard tasks={tasks.data ?? []} selected={taskId} onSelect={openTask} />
        ) : (
          <NetworkMap tasks={tasks.data ?? []} selected={taskId} onSelect={openTask} />
        )}
        <Interlocking approvals={pending} tasks={byId} onOpenTask={openTask} />
        <SignalLog events={events} tasks={byId} onOpenTask={openTask} />
      </main>
      {taskId && (
        <TaskDrawer taskId={taskId} tasks={byId} liveEvents={events} onClose={() => openTask(null)} />
      )}
    </div>
  );
}

function Gauge(props: {
  data: { budget: Project['budget']; usage: { costUsd: number; tokens: number } } | undefined;
}) {
  if (!props.data) return null;
  const { budget, usage } = props.data;
  const parts = [
    budget.usd
      ? { label: `${usd(usage.costUsd)} / ${usd(budget.usd)}`, ratio: usage.costUsd / budget.usd }
      : null,
    budget.tokens
      ? {
          label: `${tokens(usage.tokens)} / ${tokens(budget.tokens)} tok`,
          ratio: usage.tokens / budget.tokens,
        }
      : null,
  ].filter((p): p is { label: string; ratio: number } => p !== null);
  if (!parts.length)
    return (
      <p className="gauge gauge--none mono">
        {usd(usage.costUsd)} · {tokens(usage.tokens)} tok · no budget
      </p>
    );
  return (
    <div className="gauge" role="group" aria-label="Budget usage">
      {parts.map((p) => (
        <p
          key={p.label}
          className={`gauge__bar${p.ratio >= 0.9 ? ' is-hot' : ''}`}
          style={{ '--r': Math.min(1, p.ratio) } as React.CSSProperties}
        >
          <span className="mono">{p.label}</span>
        </p>
      ))}
    </div>
  );
}

function Operator() {
  const [name, setName] = useState(session.actor());
  return (
    <label className="operator">
      <span>operator</span>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => session.setActor(name)}
        size={10}
        aria-label="Operator name (recorded in the audit trail)"
      />
    </label>
  );
}

function Empty() {
  return (
    <section className="empty">
      <h2>No line yet</h2>
      <p>Create a project with the CLI, then specify tasks here:</p>
      <pre className="mono">
        factory project create --name demo --repo /abs/path/to/repo --gate 'D:unit:npm test'
      </pre>
    </section>
  );
}

function TokenGate() {
  const [token, setToken] = useState('');
  return (
    <form
      className="gate"
      onSubmit={(e) => {
        e.preventDefault();
        session.setToken(token);
        location.reload();
      }}
    >
      <h1 className="wordmark__main">Software Factory</h1>
      <p>This factory requires an API token (FACTORY_API_TOKEN). It is kept for this tab only.</p>
      <input
        type="password"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        aria-label="API token"
        autoFocus
      />
      <button className="button" type="submit">
        Enter
      </button>
    </form>
  );
}
