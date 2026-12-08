import { cn } from '@/lib/utils';
import { layoutGraph, NODE_H, NODE_W, railPath } from '@/graph';
import { humanState, stateLabel, toneOf } from '@/line';
import type { Task } from '@/model';

const LAMP = {
  live: 'fill-status-live',
  attention: 'fill-status-attention',
  clear: 'fill-status-clear',
  stopped: 'fill-status-stopped',
  idle: 'fill-status-idle',
} as const;

export function DependencyGraph(props: {
  tasks: Task[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const g = layoutGraph(props.tasks);
  if (!g.nodes.length) return <p className="p-6 text-sm text-muted-foreground">No tasks yet.</p>;
  return (
    <div className="h-full overflow-auto p-6">
      <div className="mb-4 flex items-center gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-6 bg-status-clear" /> Prerequisite done
        </span>
        <span className="flex items-center gap-2">
          <span className="inline-block w-6 border-t-2 border-dashed border-muted-foreground" /> Waiting on
          prerequisite
        </span>
      </div>
      <svg
        width={g.width}
        height={g.height}
        viewBox={`0 0 ${g.width} ${g.height}`}
        role="img"
        aria-label={`${g.nodes.length} tasks, ${g.edges.length} dependencies`}
      >
        {g.edges.map((e) => (
          <path
            key={`${e.from.task.id}-${e.to.task.id}`}
            d={railPath(e)}
            data-state={e.clear ? 'clear' : 'waiting'}
            className={cn(
              'fill-none stroke-2',
              e.clear ? 'stroke-status-clear' : 'stroke-muted-foreground [stroke-dasharray:6_5]',
            )}
          />
        ))}
        {g.nodes.map((n) => (
          <g
            key={n.task.id}
            transform={`translate(${n.x} ${n.y})`}
            role="button"
            tabIndex={0}
            aria-label={`${n.task.key} ${n.task.title}, ${humanState(n.task.state)}`}
            className="group cursor-pointer outline-none"
            onClick={() => props.onSelect(n.task.id)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && props.onSelect(n.task.id)}
          >
            <rect
              width={NODE_W}
              height={NODE_H}
              rx={8}
              className={cn(
                'fill-card stroke-border group-hover:stroke-foreground/30 group-focus-visible:stroke-ring',
                props.selected === n.task.id && 'stroke-foreground/50',
              )}
            />
            <circle cx={16} cy={20} r={4} className={LAMP[toneOf(n.task.state)]} />
            <text x={28} y={24} className="fill-muted-foreground font-mono text-[11px]">
              {n.task.key}
            </text>
            <text x={14} y={42} className="fill-foreground text-[13px] font-medium">
              {n.task.title.length > 24 ? `${n.task.title.slice(0, 23)}…` : n.task.title}
            </text>
            <text x={14} y={56} className="fill-muted-foreground text-[11px]">
              {stateLabel(n.task.state)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
