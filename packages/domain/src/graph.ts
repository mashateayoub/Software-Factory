import { FactoryError } from '@factory/contracts';

export interface GraphNode {
  ref: string;
  /** Refs of other nodes in the same graph. */
  dependsOn: readonly string[];
}

/**
 * Deterministic topological order (Kahn's algorithm, ties broken by input order).
 * Rejects duplicate refs, unknown refs, self-dependencies and cycles, reporting the cycle path.
 */
export function topologicalOrder(nodes: readonly GraphNode[]): string[] {
  const index = new Map<string, number>();
  nodes.forEach((n, i) => {
    if (index.has(n.ref)) throw new FactoryError('VALIDATION_FAILED', `duplicate task ref ${n.ref}`);
    index.set(n.ref, i);
  });
  for (const n of nodes)
    for (const d of n.dependsOn) {
      if (!index.has(d))
        throw new FactoryError('VALIDATION_FAILED', `task ${n.ref} depends on unknown ref ${d}`, {
          ref: n.ref,
          dependsOn: d,
        });
      if (d === n.ref) throw new FactoryError('VALIDATION_FAILED', `task ${n.ref} depends on itself`);
    }
  const indegree = new Map(nodes.map((n) => [n.ref, new Set(n.dependsOn).size]));
  const dependents = new Map<string, string[]>(nodes.map((n) => [n.ref, []]));
  for (const n of nodes) for (const d of new Set(n.dependsOn)) dependents.get(d)!.push(n.ref);
  const ready = nodes.filter((n) => indegree.get(n.ref) === 0).map((n) => n.ref);
  const order: string[] = [];
  while (ready.length) {
    ready.sort((a, b) => index.get(a)! - index.get(b)!);
    const ref = ready.shift()!;
    order.push(ref);
    for (const dep of dependents.get(ref)!) {
      const left = indegree.get(dep)! - 1;
      indegree.set(dep, left);
      if (left === 0) ready.push(dep);
    }
  }
  if (order.length < nodes.length) {
    const cycle = findCycle(nodes.filter((n) => !order.includes(n.ref)));
    throw new FactoryError('VALIDATION_FAILED', `dependency cycle: ${cycle.join(' → ')}`, { cycle });
  }
  return order;
}

/** A concrete cycle among the given nodes (all of which lie on or lead into a cycle). */
function findCycle(nodes: readonly GraphNode[]): string[] {
  const deps = new Map(nodes.map((n) => [n.ref, n.dependsOn.filter((d) => nodes.some((m) => m.ref === d))]));
  const path: string[] = [];
  const onPath = new Set<string>();
  const visited = new Set<string>();
  const visit = (ref: string): string[] | null => {
    if (onPath.has(ref)) return [...path.slice(path.indexOf(ref)), ref];
    if (visited.has(ref)) return null;
    visited.add(ref);
    onPath.add(ref);
    path.push(ref);
    for (const d of deps.get(ref) ?? []) {
      const found = visit(d);
      if (found) return found;
    }
    path.pop();
    onPath.delete(ref);
    return null;
  };
  for (const n of nodes) {
    const found = visit(n.ref);
    if (found) return found;
  }
  return nodes.map((n) => n.ref);
}
