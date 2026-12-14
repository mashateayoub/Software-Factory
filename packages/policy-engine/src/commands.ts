import { FactoryError } from '@factory/contracts';

export type Decision = 'allow' | 'deny' | 'requires_approval';
export interface PolicyDecision {
  decision: Decision;
  reason: string;
}

/** Flags that disable provider sandboxes/permission systems. Never allowed, at any autonomy level. */
export const FORBIDDEN_PROVIDER_ARGS = [
  /^--dangerously/i,
  /^danger-full-access$/i,
  /^bypassPermissions$/i,
  /^--yolo$/i,
  /^--full-auto$/i,
  /sandbox_mode\s*=\s*"?danger-full-access/i,
  /:danger-(full-access|no-sandbox)/i,
];

export function assertProviderArgvSafe(argv: readonly string[]): void {
  for (const a of argv)
    for (const re of FORBIDDEN_PROVIDER_ARGS)
      if (re.test(a))
        throw new FactoryError('POLICY_VIOLATION', `Forbidden provider argument: ${a}`, { argument: a });
}

/** Executables quality-gate commands may start (argv[0] basename). */
export const GATE_EXECUTABLE_ALLOWLIST = new Set([
  'npm',
  'npx',
  'node',
  'pnpm',
  'yarn',
  'tsc',
  'eslint',
  'prettier',
  'vitest',
  'jest',
  'python',
  'python3',
  'pytest',
  'ruff',
  'mypy',
  'go',
  'cargo',
  'make',
  'git',
]);

const DENIED_ARG_PATTERNS: Array<[RegExp, string]> = [
  [/^(sudo|su|doas)$/, 'privilege escalation'],
  [/^(curl|wget|nc|ncat|ssh|scp)$/, 'network tools'],
  [/^--force(-with-lease)?$|^-f$/, 'force flags'],
  [/^rm$/, 'file deletion'],
];
const GIT_READ_ONLY = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files']);
const NPM_SCRIPT_CMDS = new Set(['test', 'run', 't', 'exec', 'ci']);

const basename = (p: string) => p.split('/').pop() ?? p;

/** Evaluate a quality-gate command (argv form; there is never a shell). */
export function evaluateGateCommand(argv: readonly string[]): PolicyDecision {
  const exe = argv[0];
  if (!exe) return { decision: 'deny', reason: 'empty command' };
  const name = basename(exe);
  if (!GATE_EXECUTABLE_ALLOWLIST.has(name))
    return { decision: 'deny', reason: `executable "${name}" is not on the gate allowlist` };
  for (const arg of argv)
    for (const [re, why] of DENIED_ARG_PATTERNS)
      if (re.test(arg)) return { decision: 'deny', reason: `argument "${arg}" denied (${why})` };
  if (name === 'git' && !GIT_READ_ONLY.has(argv[1] ?? ''))
    return { decision: 'deny', reason: `git ${argv[1] ?? ''} is not a read-only git command` };
  if ((name === 'npm' || name === 'pnpm' || name === 'yarn') && argv[1] && !NPM_SCRIPT_CMDS.has(argv[1]))
    return { decision: 'requires_approval', reason: `${name} ${argv[1]} may change dependencies` };
  return { decision: 'allow', reason: `${name} allowed for quality gates` };
}
