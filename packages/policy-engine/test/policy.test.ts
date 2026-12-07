import { describe, expect, it } from 'vitest';
import {
  assertProviderArgvSafe,
  autonomyPermissions,
  checkFileScope,
  evaluateGateCommand,
  globToRegExp,
} from '../src/index.js';
import { globsOverlap, matchesAny, scopeOverlaps } from '../src/index.js';

describe('provider argv policy', () => {
  it.each([
    ['--dangerously-bypass-approvals-and-sandbox'],
    ['--dangerously-skip-permissions'],
    ['bypassPermissions'],
    ['danger-full-access'],
  ])('rejects %s', (flag) => {
    expect(() => assertProviderArgvSafe(['codex', 'exec', flag])).toThrow(/Forbidden/);
  });
  it('allows sandboxed argv', () =>
    expect(() => assertProviderArgvSafe(['codex', 'exec', '--sandbox', 'workspace-write'])).not.toThrow());
});

describe('gate command policy', () => {
  it('allows test runners', () => expect(evaluateGateCommand(['npm', 'test']).decision).toBe('allow'));
  it('denies unknown executables', () =>
    expect(evaluateGateCommand(['bash', '-c', 'x']).decision).toBe('deny'));
  it('denies network tools and force flags', () => {
    expect(evaluateGateCommand(['git', 'push', '--force']).decision).toBe('deny');
    expect(evaluateGateCommand(['npx', 'curl']).decision).toBe('deny');
  });
  it('denies mutating git', () => expect(evaluateGateCommand(['git', 'reset']).decision).toBe('deny'));
  it('requires approval for dependency changes', () =>
    expect(evaluateGateCommand(['npm', 'install', 'left-pad']).decision).toBe('requires_approval'));
});

describe('file scope', () => {
  it('globs', () => {
    expect(globToRegExp('src/**').test('src/a/b.ts')).toBe(true);
    expect(globToRegExp('src/*.ts').test('src/a/b.ts')).toBe(false);
    expect(globToRegExp('**/*.test.js').test('test/math.test.js')).toBe(true);
  });
  it('flags out-of-scope and protected paths', () => {
    expect(
      checkFileScope(
        ['src/math.js', 'package.json', 'CLAUDE.md', '.github/workflows/ci.yml'],
        ['src/**', '**'],
      ),
    ).toEqual([
      { path: 'CLAUDE.md', reason: 'protected-path' },
      { path: '.github/workflows/ci.yml', reason: 'protected-path' },
    ]);
    expect(checkFileScope(['package.json'], ['src/**'])).toEqual([
      { path: 'package.json', reason: 'outside-allowed-scope' },
    ]);
  });
});

describe('autonomy', () => {
  it('level 2 never merges without approval', () => {
    const p = autonomyPermissions(2);
    expect(p.mayModifyCode).toBe(true);
    expect(p.mayMergeWithoutApproval('low')).toBe(false);
  });
  it('level 0 is advisory', () => expect(autonomyPermissions(0).mayModifyCode).toBe(false));
  it('level 3 may auto-merge only low risk', () => {
    expect(autonomyPermissions(3).mayMergeWithoutApproval('low')).toBe(true);
    expect(autonomyPermissions(3).mayMergeWithoutApproval('high')).toBe(false);
  });
});

describe('scope overlap (file ownership)', () => {
  it('is exact for the supported glob syntax', () => {
    const cases: Array<[string, string, boolean]> = [
      ['src/**', 'src/math.js', true],
      ['src/api/**', 'src/ui/**', false],
      ['src/a/*.js', 'src/b/**', false],
      ['docs/readme.md', 'docs/readme.md', true],
      ['docs', 'docs/guide.md', false], // a literal pattern matches only that path
      ['test/*.test.js', 'src/**', false],
      ['src/*.js', 'src/*.ts', false], // previously serialised conservatively
      ['src/*.js', 'src/**/*.js', true],
      ['src/**/*.test.ts', 'src/core/*.ts', true],
      ['src/**/*.test.ts', 'src/core/*.js', false],
      ['**/*.md', 'docs/**', true],
      ['**/CHANGELOG.md', 'src/**/*.ts', false],
      ['src/?.js', 'src/ab.js', false],
      ['src/?.js', 'src/*.js', true],
      ['src/*', 'src/a/b.js', false], // `*` never crosses '/'
      ['src/**.js', 'src/a/b.js', true], // bare `**` crosses '/'
    ];
    for (const [a, b, expected] of cases) {
      expect([a, b, globsOverlap(a, b)]).toEqual([a, b, expected]);
      expect(globsOverlap(b, a)).toBe(expected); // symmetric
    }
    expect(scopeOverlaps(['src/api/**', 'test/api/**'], ['src/ui/**', 'test/**'])).toEqual([
      ['test/api/**', 'test/**'],
    ]);
  });

  it('agrees with the scope checker on concrete paths', () => {
    const globs = ['src/**', 'src/*.js', 'src/**/*.test.ts', '**/*.md', 'docs', 'src/?.js', 'src/**.js'];
    const paths = ['src/a.js', 'src/x/y.js', 'src/x/y.test.ts', 'docs', 'docs/a.md', 'README.md', 'src/b.js'];
    for (const a of globs)
      for (const b of globs) {
        const witness = paths.some((p) => matchesAny(p, [a]) && matchesAny(p, [b]));
        if (witness) expect([a, b, globsOverlap(a, b)]).toEqual([a, b, true]);
      }
  });
});

describe('scope overlap: randomized cross-check against the matcher', () => {
  it('never reports disjoint scopes when a common path exists (seeded)', () => {
    let seed = 42;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    const pick = <T>(xs: readonly T[]) => xs[rnd(xs.length)]!;
    const globTokens = ['a', 'b', '/', '*', '?', '**', '**/', '.js'] as const;
    const tokens = () => Array.from({ length: 1 + rnd(5) }, () => pick(globTokens));
    // A concrete path generated from a glob's tokens by filling each wildcard at random.
    const fill: Record<string, () => string> = {
      '*': () => pick(['', 'a', 'ab', 'b.js']),
      '?': () => pick(['a', 'b']),
      '**': () => pick(['', 'a', 'a/b', 'a/b.js']),
      '**/': () => pick(['', 'a/', 'a/b/']),
    };
    const instantiate = (ts: readonly string[]) => ts.map((t) => fill[t]?.() ?? t).join('');
    let witnessed = 0;
    for (let i = 0; i < 20000; i++) {
      const [ta, tb] = [tokens(), tokens()];
      const [a, b] = [ta.join(''), tb.join('')];
      const p = instantiate(rnd(2) ? ta : tb);
      if (matchesAny(p, [a]) && matchesAny(p, [b])) {
        witnessed++;
        expect([a, b, p, globsOverlap(a, b)]).toEqual([a, b, p, true]);
      }
    }
    expect(witnessed).toBeGreaterThan(150); // the check exercised real overlaps
  });
});
