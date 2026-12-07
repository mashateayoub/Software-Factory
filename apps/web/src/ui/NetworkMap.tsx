import { layoutGraph, NODE_H, NODE_W, railPath } from '../graph';
import { humanState, toneOf } from '../line';
import type { Task } from '../model';

/** The project's dependency graph as a network map: tasks are stations, dependencies are rails. */
export function NetworkMap(props: {
  tasks: Task[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const g = layoutGraph(props.tasks);
  if (!g.nodes.length) return <p className="muted pad">No tasks yet.</p>;
  return (
    <section className="network" aria-label="Dependency network">
      <p className="network__legend">
        <span className="network__key network__key--clear" /> prerequisite completed
        <span className="network__key network__key--danger" /> waiting on prerequisite
      </p>
      <svg
        className="network__map"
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
            className={`rail rail--${e.clear ? 'clear' : 'danger'}`}
          />
        ))}
        {g.nodes.map((n) => (
          <g
            key={n.task.id}
            className={`node node--${toneOf(n.task.state)}${props.selected === n.task.id ? ' is-selected' : ''}`}
            transform={`translate(${n.x} ${n.y})`}
            role="button"
            tabIndex={0}
            aria-label={`${n.task.key} ${n.task.title}, ${humanState(n.task.state)}`}
            onClick={() => props.onSelect(n.task.id)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && props.onSelect(n.task.id)}
          >
            <rect width={NODE_W} height={NODE_H} rx={3} className="node__box" />
            <rect width={4} height={NODE_H} className="node__lamp" />
            <text x={14} y={24} className="node__key">
              {n.task.key}
            </text>
            <text x={14} y={42} className="node__title">
              {n.task.title.length > 26 ? `${n.task.title.slice(0, 25)}…` : n.task.title}
            </text>
            <text x={14} y={56} className="node__state">
              {humanState(n.task.state)}
            </text>
          </g>
        ))}
      </svg>
    </section>
  );
}
