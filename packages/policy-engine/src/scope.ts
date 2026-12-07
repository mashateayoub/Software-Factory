/** Minimal glob → RegExp: `**` any depth, `*` within a segment, `?` one char. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export const matchesAny = (path: string, globs: readonly string[]) =>
  globs.some((g) => globToRegExp(g).test(path));

/**
 * Paths agents may never change without a human: instruction files (prompt-injection persistence),
 * factory policy, CI, secrets. These are violations even if a task's allowedPaths match them.
 */
export const PROTECTED_PATHS = [
  '.git/**',
  '.factory/**',
  '.claude/**',
  '.codex/**',
  'AGENTS.md',
  'CLAUDE.md',
  '**/AGENTS.md',
  '**/CLAUDE.md',
  '.github/workflows/**',
  '.env',
  '.env.*',
  '**/.env',
  '**/.env.*',
];

export interface ScopeViolation {
  path: string;
  reason: 'outside-allowed-scope' | 'protected-path';
}

export function checkFileScope(
  changed: readonly string[],
  allowedGlobs: readonly string[],
): ScopeViolation[] {
  const violations: ScopeViolation[] = [];
  for (const path of changed) {
    if (matchesAny(path, PROTECTED_PATHS)) violations.push({ path, reason: 'protected-path' });
    else if (!matchesAny(path, allowedGlobs)) violations.push({ path, reason: 'outside-allowed-scope' });
  }
  return violations;
}

/**
 * Glob → NFA with the same semantics as globToRegExp: `*` = any run of non-'/' chars, `?` = one
 * non-'/' char, a double star = any run of chars, and a double star followed by '/' = empty or any
 * run ending in '/'. Everything else is literal.
 */
type CharClass = { lit: string } | 'nonslash' | 'any';
interface Nfa {
  eps: number[][];
  edges: Array<Array<{ cls: CharClass; to: number }>>;
  final: number;
}

function globToNfa(glob: string): Nfa {
  const eps: number[][] = [[]];
  const edges: Nfa['edges'] = [[]];
  const state = () => {
    eps.push([]);
    edges.push([]);
    return eps.length - 1;
  };
  let cur = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      const next = state();
      if (glob[i + 1] === '/') {
        i++;
        const inner = state(); // (?:.*/)? : skip, or any chars then '/'
        eps[cur]!.push(next, inner);
        edges[inner]!.push({ cls: 'any', to: inner }, { cls: { lit: '/' }, to: next });
      } else {
        eps[cur]!.push(next); // .*
        edges[cur]!.push({ cls: 'any', to: cur });
      }
      cur = next;
    } else if (c === '*') {
      const next = state();
      eps[cur]!.push(next);
      edges[cur]!.push({ cls: 'nonslash', to: cur });
      cur = next;
    } else {
      const next = state();
      edges[cur]!.push({ cls: c === '?' ? 'nonslash' : { lit: c }, to: next });
      cur = next;
    }
  }
  return { eps, edges, final: cur };
}

function closure(n: Nfa, states: Iterable<number>): Set<number> {
  const out = new Set(states);
  const stack = [...out];
  while (stack.length) {
    for (const t of n.eps[stack.pop()!]!) {
      if (out.has(t)) continue;
      out.add(t);
      stack.push(t);
    }
  }
  return out;
}

/** Is there a character accepted by both classes? */
function compatible(a: CharClass, b: CharClass): boolean {
  if (a === 'any' || b === 'any') return true;
  if (a === 'nonslash' && b === 'nonslash') return true;
  if (a === 'nonslash') return (b as { lit: string }).lit !== '/';
  if (b === 'nonslash') return a.lit !== '/';
  return a.lit === b.lit;
}

/**
 * Exact: true if some path matches both globs, i.e. two tasks with these patterns could modify
 * the same file. Product-automaton reachability over the two globs' NFAs.
 */
export function globsOverlap(a: string, b: string): boolean {
  const [na, nb] = [globToNfa(a), globToNfa(b)];
  const seen = new Set<string>();
  const queue: Array<[number, number]> = [];
  const push = (x: number, y: number) => {
    for (const cx of closure(na, [x]))
      for (const cy of closure(nb, [y])) {
        const k = `${cx},${cy}`;
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push([cx, cy]);
      }
  };
  push(0, 0);
  while (queue.length) {
    const [x, y] = queue.shift()!;
    if (x === na.final && y === nb.final) return true;
    for (const ea of na.edges[x]!)
      for (const eb of nb.edges[y]!) if (compatible(ea.cls, eb.cls)) push(ea.to, eb.to);
  }
  return false;
}

/** Pairs of globs from two file scopes that can match a common path (empty = disjoint scopes). */
export function scopeOverlaps(a: readonly string[], b: readonly string[]): Array<[string, string]> {
  return a.flatMap((x) => b.filter((y) => globsOverlap(x, y)).map((y) => [x, y] as [string, string]));
}
