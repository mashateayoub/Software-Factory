import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  FactoryError,
  type AcceptedFinding,
  type CommandEvidence,
  type GateCommandSpec,
  type GateResult,
  type Quality,
  type Scanners,
} from '@factory/contracts';
import type { WeakenedTest } from '@factory/code-index';
import { evaluateGateCommand } from '@factory/policy-engine';
import { redactSecrets, tail } from '@factory/provider-sdk';
import { containerExecutor, hostExecutor, type GateExecutor, type GateSandbox } from './sandbox.js';
import { addedLines, scanPatchForSecrets } from './secrets.js';
import { architectureGate, weakenedTestsGate } from './code-gates.js';
import { scanInfrastructure } from './infrastructure.js';
import { changedLineCoverage, readTests } from './reports.js';
import { scanCode, scanDependencies, scannerGate, type ChangeRange } from './scanners.js';

export * from './sandbox.js';
export * from './services.js';
export * from './secrets.js';
export * from './scanners.js';
export * from './infrastructure.js';
export * from './images.js';
export * from './code-gates.js';
export * from './reports.js';
export * from './old-code.js';
export * from './skill-scripts.js';
export * from './dependencies.js';

export type GateCommand = GateCommandSpec;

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
  /** Scanner findings a person decided to live with, with their dates. */
  acceptedFindings?: readonly AcceptedFinding[];
  /** Where downloaded scanner rules are kept between runs (default: the artifact directory). */
  scannerCacheDir?: string;
  /** The project's architecture rules and test policy; need `change` as well. */
  quality?: Pick<Quality, 'architecture' | 'tests'>;
  /** Weakened tests a person accepted for this task. */
  acceptedTests?: readonly string[];
  onWeakenedTests?: (open: WeakenedTest[]) => void;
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
      // Never fall back to the host: no sandbox means no gate run. A service that does not start is
      // nothing an agent could repair in the code.
      const unavailable = e instanceof FactoryError && e.code === 'GATE_UNAVAILABLE';
      return sandboxFailure(opts, (e as Error).message, unavailable);
    }
  } else executor = hostExecutor(opts.workspacePath);
  try {
    const results = await runCommandGates(opts, executor, setupNote);
    results.push(await secretsGate(opts), ...(await scannerGates(opts)), ...(await codeGates(opts)));
    return results;
  } finally {
    await executor.close();
  }
}

/** Every configured gate fails with the sandbox error; the secret scan still runs on the patch. */
async function sandboxFailure(
  opts: RunGatesOptions,
  reason: string,
  unavailable = false,
): Promise<GateResult[]> {
  // Every gate with configured commands fails, E included: the built-in secret scan below does not
  // stand in for configured security commands that never ran.
  const gates = [...new Set(opts.commands.map((c) => c.gate))];
  const results: GateResult[] = gates.map((gate) => ({
    gate,
    status: 'FAILED',
    summary: `${GATE_NAMES[gate]} — not run: ${redactSecrets(reason)}`,
    blocking: true,
    ...(unavailable ? { unavailable: true } : {}),
    evidence: [],
  }));
  results.push(await secretsGate(opts), ...(await scannerGates(opts)), ...(await codeGates(opts)));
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
  const on = Object.values(scanners).some((x) => x.mode !== 'off');
  if (on && !change) throw new Error('scanners are enabled but no commits were given to compare');
  if (scanners.dependencies.mode !== 'off')
    results.push(
      scannerGate(
        'dependencies',
        scanners.dependencies,
        await scanDependencies(change!, common),
        opts.acceptedFindings,
      ),
    );
  if (scanners.staticAnalysis.mode !== 'off')
    results.push(
      scannerGate(
        'staticAnalysis',
        scanners.staticAnalysis,
        await scanCode(change!, { ...common, cacheDir: opts.scannerCacheDir ?? opts.artifactDir }),
        opts.acceptedFindings,
      ),
    );
  if (scanners.infrastructure.mode !== 'off')
    results.push(
      scannerGate(
        'infrastructure',
        scanners.infrastructure,
        await scanInfrastructure(change!, {
          ...common,
          cacheDir: opts.scannerCacheDir ?? opts.artifactDir,
          buildImages: scanners.infrastructure.buildImages === true,
        }),
        opts.acceptedFindings,
      ),
    );
  return results;
}

/** Checks the factory makes on the code itself, without running it. */
async function codeGates(opts: RunGatesOptions): Promise<GateResult[]> {
  if (!opts.quality || !opts.change) return [];
  const architecture = await architectureGate(opts.quality.architecture, opts.change);
  const tests = await weakenedTestsGate(opts.quality.tests, opts.change, opts.acceptedTests ?? []);
  if (tests) opts.onWeakenedTests?.(tests.weakened);
  return [architecture, tests?.result].filter((r): r is GateResult => !!r);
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
      const tests = gate === 'D' ? await readTests(cmd, r.stdout, executor) : null;
      const coverage =
        gate === 'D' && cmd.coverage && opts.patch
          ? changedLineCoverage((await executor.read(cmd.coverage)) ?? '', patchLines(opts.patch))
          : null;
      for (const [i, path] of (cmd.artifacts ?? []).entries()) {
        const to = join(opts.artifactDir, `gate-${gate}-${cmd.name.replace(/[^\w.-]/g, '_')}-files`);
        await mkdir(to, { recursive: true });
        if (!(await executor.collect(path, join(to, `${i}-${basename(path)}`)).catch(() => false)))
          notes.push(`${cmd.name}: nothing kept from ${path} (missing or too large)`);
      }
      evidence.push({
        ...(tests?.counts ? { tests: tests.counts } : {}),
        ...(coverage ? { coverage } : {}),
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
        // What a database says about a failed test is often the only explanation.
        for (const s of await executor.services()) {
          if (!s.running) notes.push(`service ${s.name} stopped (exit ${s.exitCode})`);
          evidence.push({
            name: `service ${s.name}`,
            argv: [s.image],
            exitCode: s.exitCode,
            durationMs: 0,
            timedOut: false,
            stdoutTail: redactSecrets(tail(s.log, 3000)),
            stderrTail: '',
          });
        }
        status = 'FAILED';
        notes.push(`${cmd.name}: ${r.timedOut ? 'timed out' : `exit ${r.exitCode}`}`);
        if (tests?.counts?.failures.length) notes.push(`failing: ${tests.counts.failures.join(', ')}`);
      } else if (tests?.counts?.failed) {
        // A wrapper can end with 0 although its own report names failed tests.
        status = 'FAILED';
        const names = tests.counts.failures.join(', ');
        notes.push(`${cmd.name}: exit 0, but ${tests.counts.failed} failed${names ? ` (${names})` : ''}`);
      } else if (tests?.counts && tests.counts.total - tests.counts.skipped === 0) {
        // Exit code 0 with nothing executed is the easiest way to look green.
        status = 'FAILED';
        notes.push(
          `${cmd.name}: ran no tests${tests.counts.skipped ? ` (${tests.counts.skipped} skipped)` : ''}`,
        );
      } else {
        const c = tests?.counts;
        notes.push(
          [
            `${cmd.name}: ok`,
            c ? `${c.passed} passed${c.skipped ? `, ${c.skipped} skipped` : ''}` : '',
            coverage?.total
              ? `${Math.round((100 * coverage.covered) / coverage.total)}% of changed lines covered`
              : '',
          ]
            .filter(Boolean)
            .join(', '),
        );
        if (tests?.unreadable) {
          if (status === 'PASSED') status = 'WARNING';
          notes.push(`${cmd.name}: ${tests.unreadable}`);
        }
      }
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

function patchLines(patch: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  for (const l of addedLines(patch)) out.set(l.file, (out.get(l.file) ?? new Set()).add(l.line));
  return out;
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
