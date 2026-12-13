import type { ArchitectureRule } from '@factory/contracts';
import { matchesAny } from '@factory/policy-engine';
import type { CodeIndex } from './index.js';

export interface ArchitectureViolation {
  rule: string;
  file: string;
  line: number;
  /** What is imported, or the cycle. */
  target: string;
  message: string;
  /** For a cycle: every import that is part of one in this group of files, to recognise new ones. */
  cyclic?: CyclicImport[];
}
interface CyclicImport {
  from: string;
  to: string;
  line: number;
}

const within = (path: string, globs: readonly string[]) => matchesAny(path, globs);
const external = (target: string) => target.startsWith('npm:');

/** The shortest way back to `start` along the given imports, beginning with `first` when it is given. */
function cyclePath(imports: readonly CyclicImport[], start: string, first?: string): string[] {
  const next = new Map<string, string[]>();
  for (const i of imports) next.set(i.from, [...(next.get(i.from) ?? []), i.to]);
  const from = new Map<string, string>(first ? [[first, start]] : []);
  const queue = [first ?? start];
  while (queue.length) {
    const p = queue.shift()!;
    for (const q of next.get(p) ?? []) {
      if (q === start) {
        const path = [p];
        while (path[0] !== start) path.unshift(from.get(path[0]!)!);
        return [...path, start];
      }
      if (!from.has(q)) {
        from.set(q, p);
        queue.push(q);
      }
    }
  }
  return [start]; // not reached: every import given is part of a cycle
}

/** Groups of files that import each other in a circle, as the imports between them. */
function cycles(index: CodeIndex, files: readonly string[]): CyclicImport[][] {
  const member = new Set(files);
  const next = (p: string) =>
    [
      ...new Set(
        index.modules
          .get(p)!
          // A type-only import disappears at run time: it cannot form a cycle.
          .imports.filter((i) => !i.typeOnly && i.path && member.has(i.path) && i.path !== p)
          .map((i) => i.path!),
      ),
    ].sort();
  // Tarjan, iterative: a deep import chain must not overflow the stack.
  const num = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  for (const root of [...files].sort()) {
    if (num.has(root)) continue;
    const work: Array<{ p: string; edges: string[]; i: number }> = [];
    const open = (p: string) => {
      num.set(p, num.size);
      low.set(p, num.get(p)!);
      stack.push(p);
      onStack.add(p);
      work.push({ p, edges: next(p), i: 0 });
    };
    open(root);
    while (work.length) {
      const top = work.at(-1)!;
      if (top.i < top.edges.length) {
        const q = top.edges[top.i++]!;
        if (!num.has(q)) open(q);
        else if (onStack.has(q)) low.set(top.p, Math.min(low.get(top.p)!, num.get(q)!));
        continue;
      }
      work.pop();
      const parent = work.at(-1);
      if (parent) low.set(parent.p, Math.min(low.get(parent.p)!, low.get(top.p)!));
      if (low.get(top.p) === num.get(top.p)) {
        const group: string[] = [];
        let q: string;
        do {
          q = stack.pop()!;
          onStack.delete(q);
          group.push(q);
        } while (q !== top.p);
        if (group.length > 1) components.push(group);
      }
    }
  }
  return components.map((group) => {
    const set = new Set(group);
    return [...group].sort().flatMap((from) =>
      next(from)
        .filter((to) => set.has(to))
        .map((to) => ({
          from,
          to,
          line: index.modules.get(from)!.imports.find((i) => i.path === to && !i.typeOnly)!.line,
        })),
    );
  });
}

const cycleViolation = (rule: string, imports: CyclicImport[], at?: CyclicImport): ArchitectureViolation => {
  const path = cyclePath(imports, at?.from ?? imports[0]!.from, at?.to);
  return {
    rule,
    file: path[0]!,
    line: imports.find((i) => i.from === path[0] && i.to === path[1])?.line ?? 1,
    target: path.join(' → '),
    message: `import cycle: ${path.join(' → ')}`,
    cyclic: imports,
  };
};

/** Every place where a commit breaks the project's architecture rules. */
export function architectureViolations(
  index: CodeIndex,
  rules: readonly ArchitectureRule[],
): ArchitectureViolation[] {
  const out: ArchitectureViolation[] = [];
  for (const r of rules) {
    if (r.kind === 'no-cycles') {
      const files = [...index.modules.keys()].filter((p) => within(p, r.within));
      for (const c of cycles(index, files)) out.push(cycleViolation(r.id, c));
      continue;
    }
    for (const m of index.modules.values())
      for (const i of m.imports) {
        const broken =
          r.kind === 'forbid'
            ? within(m.path, r.from) && within(i.target, r.to)
            : r.kind === 'only'
              ? within(m.path, r.from) &&
                !within(i.target, r.from) &&
                !within(i.target, r.to) &&
                // Packages from outside are judged only when the rule talks about packages.
                (!external(i.target) || r.to.some(external))
              : within(i.target, [r.area]) && !within(m.path, [r.area]) && !within(i.target, r.entry);
        if (broken)
          out.push({
            rule: r.id,
            file: m.path,
            line: i.line,
            target: i.target,
            message:
              r.kind === 'entry'
                ? `${i.target} is internal to ${r.area}; import ${r.entry.join(' or ')} instead`
                : `must not import ${i.target}`,
          });
      }
  }
  return out;
}

/**
 * Violations of `head` that `base` does not have. Matched by rule, file and target, so old violations do
 * not block, also when lines move; a second import of the same thing in the same file is not new either.
 */
export function introducedViolations(
  base: readonly ArchitectureViolation[],
  head: readonly ArchitectureViolation[],
): ArchitectureViolation[] {
  const key = (v: ArchitectureViolation) => `${v.rule}\0${v.file}\0${v.target}`;
  const known = new Set(base.map(key));
  const edge = (rule: string, i: CyclicImport) => `${rule}\0${i.from}\0${i.to}`;
  const cyclic = new Set(base.flatMap((v) => v.cyclic?.map((i) => edge(v.rule, i)) ?? []));
  const seen = new Set<string>();
  return head.flatMap((v) => {
    if (v.cyclic) {
      // Files that were already in a cycle can get another one: what counts is the import that is new in it.
      const added = v.cyclic.find((i) => !cyclic.has(edge(v.rule, i)));
      return added ? [cycleViolation(v.rule, v.cyclic, added)] : [];
    }
    return !known.has(key(v)) && !seen.has(key(v)) && seen.add(key(v)) ? [v] : [];
  });
}
