import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CommandEvidence, CommandSpec, GateId, GateResult, Scanners } from '@factory/contracts';
import { evaluateGateCommand } from '@factory/policy-engine';
import { redactSecrets, tail } from '@factory/provider-sdk';
import { containerExecutor, hostExecutor, type GateExecutor, type GateSandbox } from './sandbox.js';
import { scanPatchForSecrets } from './secrets.js';
import { scanCode, scanDependencies, scannerGate, type ChangeRange } from './scanners.js';

export * from './sandbox.js';
export * from './secrets.js';
export * from './scanners.js';

export interface GateCommand extends CommandSpec {
  gate: Extract<GateId, 'C' | 'D' | 'E'>;
}

export interface RunGatesOptions {
  workspacePath: string;
  commands: readonly GateCommand[];
  /** Directory where full (redacted) command output is stored. */
  artifactDir: string;
  signal?: AbortSignal;
  /** Where commands run (default: host, for callers that predate the sandbox). */
  sandbox?: GateSandbox;
  /** The change under review: its added lines are scanned for secrets (gate E). */
  patch?: string;
  /** The project's scanner settings, and the commits to compare. Both are needed for a scan. */
  scanners?: Scanners;
  change?: ChangeRange;
  /** Where downloaded scanner rules are kept between runs (default: the artifact directory). */
  scannerCacheDir?: string;
  /** Test hook: docker binary. */
  docker?: string;
}

const GATE_NAMES: Record<'C' | 'D' | 'E', string> = { C: 'source code quality', D: 'testing', E: 'security' };

/**
 * Deterministic quality gates C (lint/typecheck/build) and D (tests). The evidence is what the
 * commands actually did; agent claims are never consulted.
 */
export async function runGates(opts: RunGatesOptions): Promise<GateResult[]> {
  await mkdir(opts.artifactDir, { recursive: true });
  const sandbox = opts.sandbox ?? { mode: 'host' as const, image: '', memoryMb: 0, cpus: 0, pidsLimit: 0 };
  let executor: GateExecutor;
  let setupNote = '';
  if (sandbox.mode === 'container' && opts.commands.length) {
    try {
      const setupDecision = sandbox.setup?.length ? evaluateGateCommand(sandbox.setup) : null;
      if (setupDecision && setupDecision.decision !== 'allow')
        return sandboxFailure(opts, `setup command ${setupDecision.decision}: ${setupDecision.reason}`);
      const c = await containerExecutor(opts.workspacePath, sandbox, {
        ...(opts.docker ? { docker: opts.docker } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      if (c.setup && c.setup.exitCode !== 0) {
        await c.close();
        return sandboxFailure(
          opts,
          `setup ${sandbox.setup!.join(' ')} failed (exit ${c.setup.exitCode}): ${tail(c.setup.stderr || c.setup.stdout, 1500)}`,
        );
      }
      if (c.setup) setupNote = ` (after setup: ${sandbox.setup!.join(' ')})`;
      executor = c;
    } catch (e) {
      // Never fall back to the host: no sandbox means no gate run.
      return sandboxFailure(opts, (e as Error).message);
    }
  } else executor = hostExecutor(opts.workspacePath);
  try {
    const results = await runCommandGates(opts, executor, setupNote);
    results.push(await secretsGate(opts), ...(await scannerGates(opts)));
    return results;
  } finally {
    await executor.close();
  }
}

/** Every configured gate fails with the sandbox error; the secret scan still runs on the patch. */
async function sandboxFailure(opts: RunGatesOptions, reason: string): Promise<GateResult[]> {
  // Every gate with configured commands fails, E included: the built-in secret scan below does not
  // stand in for configured security commands that never ran.
  const gates = [...new Set(opts.commands.map((c) => c.gate))];
  const results: GateResult[] = gates.map((gate) => ({
    gate,
    status: 'FAILED',
    summary: `${GATE_NAMES[gate]} — not run: ${reason}`,
    blocking: true,
    evidence: [],
  }));
  results.push(await secretsGate(opts), ...(await scannerGates(opts)));
  return results;
}

/** Dependency and static-analysis scans, when the project turned them on. */
async function scannerGates(opts: RunGatesOptions): Promise<GateResult[]> {
  const { scanners, change } = opts;
  if (!scanners) return [];
  const common = {
    scratchRoot: opts.artifactDir,
    ...(opts.docker ? { docker: opts.docker } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  };
  const results: GateResult[] = [];
  const on = scanners.dependencies.mode !== 'off' || scanners.staticAnalysis.mode !== 'off';
  if (on && !change) throw new Error('scanners are enabled but no commits were given to compare');
  if (scanners.dependencies.mode !== 'off')
    results.push(
      scannerGate('dependency scan', scanners.dependencies, await scanDependencies(change!, common)),
    );
  if (scanners.staticAnalysis.mode !== 'off')
    results.push(
      scannerGate(
        'code scan',
        scanners.staticAnalysis,
        await scanCode(change!, { ...common, cacheDir: opts.scannerCacheDir ?? opts.artifactDir }),
      ),
    );
  return results;
}

/** True when the secret scan found something: that commit must never stay in the branch history. */
export const secretDetected = (results: readonly GateResult[]) =>
  results.some((r) => r.gate === 'E' && r.blocking && r.evidence.some((e) => e.name === 'secret-scan'));

/** Required checks that could not run. Repairing the code cannot fix them. */
export const unavailableGates = (results: readonly GateResult[]) => results.filter((r) => r.unavailable);

async function secretsGate(opts: RunGatesOptions): Promise<GateResult> {
  const configured = opts.commands.filter((c) => c.gate === 'E');
  const scan = await scanPatchForSecrets(opts.patch ?? '', {
    ...(opts.docker ? { docker: opts.docker } : {}),
  });
  const evidence: CommandEvidence[] = [scan.evidence];
  if (scan.status === 'unavailable')
    return {
      gate: 'E',
      status: 'WARNING',
      summary: `security — secret scan unavailable: ${scan.reason}`,
      blocking: false,
      evidence,
    };
  if (scan.findings.length)
    return {
      gate: 'E',
      status: 'FAILED',
      summary: `security — ${scan.findings.length} possible secret(s) in the change: ${scan.findings.map((f) => `${f.rule} at ${f.file}:${f.line}`).join(', ')}`,
      blocking: true,
      evidence,
    };
  return {
    gate: 'E',
    status: 'PASSED',
    summary: `security — no secrets in the change${configured.length ? ' (configured E commands run with gate commands)' : ''}`,
    blocking: false,
    evidence,
  };
}

async function runCommandGates(
  opts: RunGatesOptions,
  executor: GateExecutor,
  setupNote: string,
): Promise<GateResult[]> {
  const results: GateResult[] = [];
  for (const gate of ['C', 'D', 'E'] as const) {
    const cmds = opts.commands.filter((c) => c.gate === gate);
    if (gate === 'E' && !cmds.length) continue; // gate E is the built-in secret scan unless commands are configured
    if (!cmds.length) {
      results.push({
        gate,
        status: gate === 'D' ? 'WARNING' : 'NOT_APPLICABLE',
        summary:
          gate === 'D'
            ? 'no test command configured for this project'
            : 'no source-quality commands configured',
        blocking: false,
        evidence: [],
      });
      continue;
    }
    const evidence: CommandEvidence[] = [];
    let status: GateResult['status'] = 'PASSED';
    const notes: string[] = [];
    for (const cmd of cmds) {
      const decision = evaluateGateCommand(cmd.argv);
      if (decision.decision !== 'allow') {
        status =
          decision.decision === 'deny' ? 'FAILED' : status === 'FAILED' ? 'FAILED' : 'APPROVAL_REQUIRED';
        notes.push(`${cmd.name}: ${decision.decision} (${decision.reason})`);
        evidence.push({
          name: cmd.name,
          argv: cmd.argv,
          exitCode: null,
          durationMs: 0,
          timedOut: false,
          stdoutTail: '',
          stderrTail: `policy: ${decision.reason}`,
        });
        continue;
      }
      const r = await executor.exec(cmd.argv, {
        timeoutMs: cmd.timeoutMs,
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      const full = redactSecrets(
        `$ ${cmd.argv.join(' ')}\n# exit=${r.exitCode} timedOut=${r.timedOut} durationMs=${r.durationMs}\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`,
      );
      const artifactPath = join(opts.artifactDir, `gate-${gate}-${cmd.name.replace(/[^\w.-]/g, '_')}.log`);
      await writeFile(artifactPath, full);
      evidence.push({
        name: cmd.name,
        argv: cmd.argv,
        exitCode: r.exitCode,
        durationMs: r.durationMs,
        timedOut: r.timedOut,
        stdoutTail: tail(r.stdout, 3000),
        stderrTail: tail(r.stderr, 2000),
        artifactPath,
      });
      if (r.exitCode !== 0) {
        status = 'FAILED';
        notes.push(`${cmd.name}: ${r.timedOut ? 'timed out' : `exit ${r.exitCode}`}`);
      } else notes.push(`${cmd.name}: ok`);
    }
    results.push({
      gate,
      status,
      summary: `${GATE_NAMES[gate]} — ${notes.join('; ')} [${executor.description}${setupNote}]`,
      blocking: status === 'FAILED' || status === 'APPROVAL_REQUIRED',
      evidence,
    });
  }
  return results;
}

export const gatesPassed = (results: readonly GateResult[]) => results.every((r) => !r.blocking);

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Render gate evidence for a reviewer or a repairing implementer (trusted: produced by the factory). */
export function renderGateEvidence(results: readonly GateResult[]): string {
  return results
    .map(
      (r) =>
        `Gate ${r.gate}: ${r.status} — ${r.summary}${r.evidence
          // A scanner can exit 0 and still have found something.
          .filter((e) => e.exitCode !== 0 || (r.gate === 'E' && r.status !== 'PASSED'))
          .map(
            (e) =>
              `\n[${e.name}] exit=${e.exitCode}\n${e.stdoutTail.slice(-1500)}\n${e.stderrTail.slice(-800)}`,
          )
          .join('')}`,
    )
    .join('\n');
}
