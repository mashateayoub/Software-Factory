import type { Task } from './model';

export interface GraphNode {
  task: Task;
  layer: number;
  row: number;
  x: number;
  y: number;
}
export interface GraphEdge {
  from: GraphNode;
  to: GraphNode;
  /** Signal aspect: clear once the prerequisite is completed, otherwise at danger. */
  clear: boolean;
}
export interface GraphLayout {
  nodes: GraphNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
}

export const NODE_W = 190;
export const NODE_H = 64;
const COL_GAP = 90;
const ROW_GAP = 22;
const PAD = 24;

/**
 * Layered layout of a project's dependency graph: a task's column is the length of its longest
 * chain of prerequisites, so every rail runs left to right. Rows are ordered by key within a column.
 */
export function layoutGraph(tasks: readonly Task[]): GraphLayout {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const layerOf = (t: Task): number => {
    const known = depth.get(t.id);
    if (known !== undefined) return known;
    if (visiting.has(t.id)) return 0; // defensive: cycles are rejected by the API
    visiting.add(t.id);
    const deps = t.dependsOn.map((id) => byId.get(id)).filter((d): d is Task => !!d);
    const layer = deps.length ? 1 + Math.max(...deps.map(layerOf)) : 0;
    visiting.delete(t.id);
    depth.set(t.id, layer);
    return layer;
  };
  const columns = new Map<number, Task[]>();
  for (const t of tasks) {
    const l = layerOf(t);
    columns.set(l, [...(columns.get(l) ?? []), t]);
  }
  const nodes = new Map<string, GraphNode>();
  for (const [layer, col] of columns)
    col
      .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }))
      .forEach((task, row) =>
        nodes.set(task.id, {
          task,
          layer,
          row,
          x: PAD + layer * (NODE_W + COL_GAP),
          y: PAD + row * (NODE_H + ROW_GAP),
        }),
      );
  const edges: GraphEdge[] = [];
  for (const t of tasks)
    for (const dep of t.dependsOn) {
      const from = nodes.get(dep);
      const to = nodes.get(t.id);
      if (from && to) edges.push({ from, to, clear: from.task.state === 'COMPLETED' });
    }
  const all = [...nodes.values()];
  return {
    nodes: all,
    edges,
    width: PAD * 2 + Math.max(1, ...all.map((n) => n.layer + 1)) * (NODE_W + COL_GAP) - COL_GAP,
    height: PAD * 2 + Math.max(1, ...all.map((n) => n.row + 1)) * (NODE_H + ROW_GAP) - ROW_GAP,
  };
}

/** A rail between two nodes: leaves the right edge, enters the left edge, eased like track curvature. */
export function railPath(e: GraphEdge): string {
  const x1 = e.from.x + NODE_W;
  const y1 = e.from.y + NODE_H / 2;
  const x2 = e.to.x;
  const y2 = e.to.y + NODE_H / 2;
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
}
