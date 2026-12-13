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
}

const within = (path: string, globs: readonly string[]) => matchesAny(path, globs);
const external = (target: string) => target.startsWith('npm:');

/** Import cycles among the given files, each reported once, from its alphabetically first file. */
function cycles(index: CodeIndex, files: readonly string[]): string[][] {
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
  // One concrete shortest path per component, so the message shows a real cycle.
  return components.map((group) => {
    const set = new Set(group);
    const start = [...group].sort()[0]!;
    const from = new Map<string, string>();
    const queue = [start];
    while (queue.length) {
      const p = queue.shift()!;
      for (const q of next(p).filter((x) => set.has(x))) {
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
    return group;
  });
}

/** Every place where a commit breaks the project's architecture rules. */
export function architectureViolations(
  index: CodeIndex,
  rules: readonly ArchitectureRule[],
): ArchitectureViolation[] {
  const out: ArchitectureViolation[] = [];
  for (const r of rules) {
    if (r.kind === 'no-cycles') {
      const files = [...index.modules.keys()].filter((p) => within(p, r.within));
      for (const c of cycles(index, files))
        out.push({
          rule: r.id,
          file: c[0]!,
          line: index.modules.get(c[0]!)!.imports.find((i) => i.path === c[1])?.line ?? 1,
          target: c.join(' → '),
          message: `import cycle: ${c.join(' → ')}`,
        });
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
  const seen = new Set<string>();
  return head.filter((v) => !known.has(key(v)) && !seen.has(key(v)) && seen.add(key(v)));
}
