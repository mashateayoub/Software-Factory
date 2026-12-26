import type { FactoryEvent, Task, Waiting } from './model';

export const shortSha = (sha: string | null | undefined) => (sha ? sha.slice(0, 8) : '—');

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86_400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86_400)}d`;
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour12: false });
export const usd = (n: number) => `$${n < 1 ? n.toFixed(3) : n.toFixed(2)}`;
export const tokens = (n: number) =>
  n >= 1_000_000 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);

/** "Waiting for codex until 14:24", while the wait lasts. */
export function waitingText(w: Waiting | null, now = Date.now()): string | null {
  const until = w ? Date.parse(w.until) : 0;
  if (!w || until <= now) return null;
  const at = new Date(until);
  const day = at.toDateString() === new Date(now).toDateString();
  const options = day
    ? ({ hour: '2-digit', minute: '2-digit' } as const)
    : ({ month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } as const);
  return `Waiting for ${w.provider} until ${at.toLocaleString([], { ...options, hour12: false })}`;
}

/** One line per event for the signal log. */
export function describeEvent(e: FactoryEvent, tasks: ReadonlyMap<string, Task>): string {
  const p = e.payload;
  const key = e.taskId ? (tasks.get(e.taskId)?.key ?? 'task') : '';
  const spec = typeof p.specification === 'string' ? p.specification : '';
  switch (e.type) {
    case 'specification.created':
      return `${spec} created: ${String(p.title)}`;
    case 'specification.transitioned':
      return `${spec} ${String(p.from)} → ${String(p.to)}${p.reason ? ` · ${String(p.reason)}` : ''}`;
    case 'specification.stage.completed':
      return `${spec} ${String(p.stage)} done (${String(p.provider)})`;
    case 'specification.tasks.created': {
      const n = Array.isArray(p.tasks) ? p.tasks.length : 0;
      return `${spec} approved: ${n} task${n === 1 ? '' : 's'} created, ${String(p.decisions)} decision${p.decisions === 1 ? '' : 's'} activated`;
    }
    case 'specification.edited': {
      const n = Array.isArray(p.changes) ? p.changes.length : 0;
      return `${spec} edited: ${n} change${n === 1 ? '' : 's'} (revision ${String(p.revision)})`;
    }
    case 'specification.check.completed':
      return `${spec} analyst check of revision ${String(p.revision)}: ${
        p.status === 'done'
          ? p.verdict === 'sound'
            ? 'sound'
            : 'needs revision'
          : `failed, ${String(p.reason)}`
      }`;
    case 'specification.validated':
      return `${spec} plan ${p.passed ? 'passed' : 'failed'} validation`;
    case 'task.transitioned':
      return `${key} ${String(p.from)} → ${String(p.to)}${p.reason ? ` · ${String(p.reason)}` : ''}`;
    case 'agent.execution.started':
      return `${key || spec} ${String(p.provider)} ${String(p.role ?? p.mode)} started`;
    case 'agent.execution.completed':
    case 'agent.execution.failed':
      return `${key || spec} ${String(p.provider)} ${String(p.role ?? p.mode)} ${String(p.status)}`;
    case 'quality_gate.passed':
    case 'quality_gate.failed':
      return `${key} gate ${String(p.gate)} ${String(p.status)}`;
    case 'review.completed':
      return `${key} review by ${String(p.provider)}: ${String(p.verdict)} (${String(p.blocking)} blocking)`;
    case 'approval.requested':
      return `${key} awaits approval at ${shortSha(String(p.boundSha))}`;
    case 'merge.completed':
      return `${key} merged ${shortSha(String(p.mergedSha))} via ${String(p.via)}`;
    case 'pull_request.opened':
      return `${key} pull request #${String(p.number)} opened`;
    case 'pull_request.checks': {
      const cs = (Array.isArray(p.checks) ? p.checks : []) as Array<{ name: string; state: string }>;
      return `${key} checks: ${cs.map((c) => `${c.name} ${c.state}`).join(', ') || 'none yet'}`;
    }
    case 'release.created':
      return `release ${String(p.version)} is being prepared`;
    case 'release.prepared':
      return `release ${String(p.version)} ${p.ready ? 'is ready for approval' : 'is not ready: see what is missing'}`;
    case 'release.published':
      return `release ${String(p.version)} published as ${String(p.tag)}`;
    case 'release.approved':
      return `release ${String(p.version)} approved`;
    case 'release.unpublished':
      return `release ${String(p.version)} could not be published and awaits approval again · ${String(p.reason)}`;
    case 'release.edited':
    case 'release.rejected':
    case 'release.failed':
      return `release ${String(p.version ?? p.from)} ${e.type.slice(8)}${p.reason ? ` · ${String(p.reason)}` : ''}`;
    case 'deployment.requested':
      return `${String(p.version)} to ${String(p.environment)} awaits approval`;
    case 'deployment.approved':
    case 'deployment.rejected':
      return `${String(p.version)} to ${String(p.environment)} ${e.type.slice(11)}`;
    case 'deployment.finished':
      return `${String(p.environment)}: ${String(p.version ?? '')} ${String(p.state).toLowerCase().replace('_', ' ')}${p.reason ? ` · ${String(p.reason)}` : ''}`;
    case 'task.operational_plan.attached':
      return `${key} operational plan attached`;
    case 'task.operational_plan.approved':
      return `${key} operational plan approved`;
    case 'task.tests.accepted':
      return `${key} weakened tests accepted: ${String(p.reason)}`;
    case 'finding.accepted':
      return `${String(p.finding)} in ${String(p.subject)} accepted until ${String(p.until)}: ${String(p.reason)}`;
    case 'finding.acceptance.withdrawn':
      return `${String(p.finding)} in ${String(p.subject)} counts again`;
    case 'job.deferred':
      return `${key || spec} deferred: ${String(p.reason ?? '')}`;
    case 'task.planning.changed':
      return `${key} planning changed from ${String(p.from)} to ${String(p.to)}`;
    case 'task.criterion.changed':
      return `${key} criterion ${String(p.criterion)} is checked by ${p.person ? 'a person' : 'the gates and the reviewer'}`;
    case 'agent.event': {
      const ev = p.event as { type?: string; text?: string; command?: string; path?: string } | undefined;
      const detail = ev?.command ?? ev?.path ?? ev?.text ?? '';
      return `${key || spec} ${ev?.type ?? 'event'} ${detail}`.trim();
    }
    default:
      return `${key} ${e.type}`.trim();
  }
}

/** An acceptance criterion a person checks by hand carries a mark in its text (`@factory/domain`). */
const PERSON = /^\[person\]\s*/i;
export const criterion = (text: string) => ({ person: PERSON.test(text), text: text.replace(PERSON, '') });
