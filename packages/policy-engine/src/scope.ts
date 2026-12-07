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

const WILDCARD = /[*?[\]{}]/;

/**
 * Whether two file globs may match a common path. Conservative: when both patterns contain
 * wildcards beyond a shared literal prefix, they are assumed to overlap.
 */
export function globsMayOverlap(a: string, b: string): boolean {
  const norm = (g: string) => g.replace(/^\.\//, '').replace(/\/+$/, '');
  const [ga, gb] = [norm(a), norm(b)];
  const sa = ga.split('/');
  const sb = gb.split('/');
  for (let i = 0; i < Math.min(sa.length, sb.length); i++) {
    if (WILDCARD.test(sa[i]!) || WILDCARD.test(sb[i]!)) break;
    if (sa[i] !== sb[i]) return false;
  }
  const exactA = !WILDCARD.test(ga);
  const exactB = !WILDCARD.test(gb);
  if (exactA && exactB) return ga === gb || gb.startsWith(`${ga}/`) || ga.startsWith(`${gb}/`);
  if (exactA) return globToRegExp(gb).test(ga);
  if (exactB) return globToRegExp(ga).test(gb);
  return true;
}

/** Pairs of globs from two file scopes that may overlap (empty = the scopes are disjoint). */
export function scopeOverlaps(a: readonly string[], b: readonly string[]): Array<[string, string]> {
  return a.flatMap((x) => b.filter((y) => globsMayOverlap(x, y)).map((y) => [x, y] as [string, string]));
}
