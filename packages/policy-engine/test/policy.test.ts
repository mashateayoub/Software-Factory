import { describe, expect, it } from 'vitest';
import {
  assertProviderArgvSafe,
  autonomyPermissions,
  checkFileScope,
  evaluateGateCommand,
  globToRegExp,
} from '../src/index.js';
import { globsMayOverlap, scopeOverlaps } from '../src/index.js';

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
  it('detects overlapping and disjoint scopes', () => {
    expect(globsMayOverlap('src/**', 'src/math.js')).toBe(true);
    expect(globsMayOverlap('src/api/**', 'src/ui/**')).toBe(false);
    expect(globsMayOverlap('src/a/*.js', 'src/b/**')).toBe(false);
    expect(globsMayOverlap('docs/readme.md', 'docs/readme.md')).toBe(true);
    expect(globsMayOverlap('docs', 'docs/guide.md')).toBe(true);
    expect(globsMayOverlap('test/*.test.js', 'src/**')).toBe(false);
    expect(globsMayOverlap('src/*.js', 'src/*.ts')).toBe(true); // conservative
    expect(scopeOverlaps(['src/api/**', 'test/api/**'], ['src/ui/**', 'test/**'])).toEqual([
      ['test/api/**', 'test/**'],
    ]);
  });
});
