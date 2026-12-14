import type { CommandEvidence } from '@factory/contracts';
import { minimalEnv, runProcess, tail } from '@factory/provider-sdk';
import { scannerUser } from './scanners.js';

export const GITLEAKS_IMAGE = process.env.FACTORY_GITLEAKS_IMAGE ?? 'zricethezav/gitleaks:v8.28.0';

export interface SecretFinding {
  rule: string;
  file: string;
  line: number;
}

export interface SecretScan {
  status: 'ok' | 'unavailable';
  findings: SecretFinding[];
  reason?: string;
  evidence: CommandEvidence;
}

/** The lines a unified diff adds, with the file and new line number each came from. */
export function addedLines(patch: string): Array<{ text: string; file: string; line: number }> {
  const out: Array<{ text: string; file: string; line: number }> = [];
  let file = '';
  let line = 0;
  for (const raw of patch.split('\n')) {
    if (raw.startsWith('+++ ')) file = raw.slice(4).replace(/^b\//, '');
    else if (raw.startsWith('@@')) line = Number(/\+(\d+)/.exec(raw)?.[1] ?? 0);
    else if (raw.startsWith('+')) out.push({ text: raw.slice(1), file, line: line++ });
    else if (raw.startsWith(' ')) line++;
  }
  return out;
}

/**
 * Gate E secret scan: gitleaks over the lines the change adds (so secrets already in the repository
 * do not block every task). Runs in a network-less, capability-dropped container; values are redacted.
 */
export async function scanPatchForSecrets(
  patch: string,
  opts: { docker?: string; image?: string } = {},
): Promise<SecretScan> {
  const lines = addedLines(patch);
  const argv = [
    opts.docker ?? 'docker',
    'run',
    '--rm',
    '-i',
    '--network',
    'none',
    '--user',
    scannerUser(),
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--memory',
    '512m',
    opts.image ?? GITLEAKS_IMAGE,
    'stdin',
    '--no-banner',
    '--redact',
    '--report-format',
    'json',
    '--report-path',
    '-',
  ];
  const base = { name: 'secret-scan', argv: argv.slice(1), artifactPath: undefined };
  if (!lines.length)
    return {
      status: 'ok',
      findings: [],
      evidence: {
        ...base,
        exitCode: 0,
        durationMs: 0,
        timedOut: false,
        stdoutTail: 'no added lines to scan',
        stderrTail: '',
      },
    };
  const r = await runProcess(argv, {
    env: minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG']),
    input: lines.map((l) => l.text).join('\n') + '\n',
    timeoutMs: 300_000,
  });
  const evidence: CommandEvidence = {
    name: 'secret-scan',
    argv: base.argv,
    exitCode: r.exitCode,
    durationMs: r.durationMs,
    timedOut: r.timedOut,
    stdoutTail: '', // findings are summarised below; raw output never leaves the scanner
    stderrTail: tail(r.stderr, 1000),
  };
  if (r.exitCode !== 0 && r.exitCode !== 1)
    return {
      status: 'unavailable',
      findings: [],
      reason: (r.stderr || 'docker not reachable').trim().slice(-300),
      evidence,
    };
  // gitleaks always writes a JSON array; anything else (e.g. the docker client failing with exit 1,
  // the same code as "leaks found") means the scan did not happen: never report it as clean.
  let report: Array<{ RuleID?: string; StartLine?: number }>;
  try {
    report = JSON.parse(r.stdout) as typeof report;
    if (!Array.isArray(report)) throw new Error('not an array');
  } catch {
    return {
      status: 'unavailable',
      findings: [],
      reason: (r.stderr || 'no scanner report').trim().slice(-300),
      evidence,
    };
  }
  const findings = report.map((f) => {
    const at = lines[(f.StartLine ?? 1) - 1];
    return { rule: f.RuleID ?? 'secret', file: at?.file ?? '?', line: at?.line ?? 0 };
  });
  evidence.stdoutTail = findings.map((f) => `${f.rule} at ${f.file}:${f.line}`).join('\n');
  return { status: 'ok', findings, evidence };
}
