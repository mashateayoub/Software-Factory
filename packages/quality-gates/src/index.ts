import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CommandEvidence, CommandSpec, GateId, GateResult } from '@factory/contracts';
import { evaluateGateCommand } from '@factory/policy-engine';
import { minimalEnv, redactSecrets, runProcess, tail } from '@factory/provider-sdk';

export interface GateCommand extends CommandSpec {
  gate: Extract<GateId, 'C' | 'D'>;
}

export interface RunGatesOptions {
  workspacePath: string;
  commands: readonly GateCommand[];
  /** Directory where full (redacted) command output is stored. */
  artifactDir: string;
  signal?: AbortSignal;
}

const GATE_NAMES: Record<'C' | 'D', string> = { C: 'source code quality', D: 'testing' };

/**
 * Deterministic quality gates C (lint/typecheck/build) and D (tests). The evidence is what the
 * commands actually did; agent claims are never consulted.
 */
export async function runGates(opts: RunGatesOptions): Promise<GateResult[]> {
  await mkdir(opts.artifactDir, { recursive: true });
  const results: GateResult[] = [];
  for (const gate of ['C', 'D'] as const) {
    const cmds = opts.commands.filter((c) => c.gate === gate);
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
      const r = await runProcess(cmd.argv, {
        cwd: opts.workspacePath,
        env: minimalEnv([], { CI: 'true', FORCE_COLOR: '0' }),
        timeoutMs: cmd.timeoutMs,
        signal: opts.signal,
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
      summary: `${GATE_NAMES[gate]} — ${notes.join('; ')}`,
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
          .filter((e) => e.exitCode !== 0)
          .map(
            (e) =>
              `\n[${e.name}] exit=${e.exitCode}\n${e.stdoutTail.slice(-1500)}\n${e.stderrTail.slice(-800)}`,
          )
          .join('')}`,
    )
    .join('\n');
}
