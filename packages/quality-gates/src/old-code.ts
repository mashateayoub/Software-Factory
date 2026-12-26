import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { changedPaths, isTestFile, readBlobs, readTree, testCases } from '@factory/code-index';
import type { CommandEvidence, GateCommandSpec, GateResult, ScannerFinding } from '@factory/contracts';
import { evaluateGateCommand } from '@factory/policy-engine';
import { minimalEnv, redactSecrets, runProcess, tail } from '@factory/provider-sdk';
import { failuresFromOutput, readTests } from './reports.js';
import { scanInfrastructure } from './infrastructure.js';
import { containerExecutor, hostExecutor, type GateSandbox } from './sandbox.js';
import {
  scanCode,
  scanDependencies,
  type ChangeRange,
  type ScanFinding,
  type ScanOptions,
} from './scanners.js';

/** The tree of an empty repository: comparing with it reports everything a commit contains. */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export interface OldCodeOptions {
  change: ChangeRange;
  commands: readonly GateCommandSpec[];
  sandbox: GateSandbox;
  /** fails: the tests must show a bug. passes: they must record behaviour that was already there. */
  expect: 'fails' | 'passes';
  /** Temporary checkouts are created here. */
  scratchRoot: string;
  docker?: string;
  signal?: AbortSignal;
}

interface Run {
  ok: boolean;
  ran: number;
  failures: string[];
  evidence: CommandEvidence[];
  /** The tests could not run at all. */
  broken?: string;
}

async function git(repo: string, args: string[]) {
  const r = await runProcess(['git', '-C', repo, ...args], { env: minimalEnv(), timeoutMs: 120_000 });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.trim().slice(-300)}`);
}

/** The project's test commands against the old code, with the given files taken from the new one. */
async function runOnOldCode(o: OldCodeOptions, files: readonly string[]): Promise<Run> {
  await mkdir(o.scratchRoot, { recursive: true });
  const parent = await mkdtemp(join(o.scratchRoot, 'old-code-'));
  const dir = join(parent, 'checkout');
  const { repoPath, base, head } = o.change;
  try {
    await git(repoPath, ['worktree', 'add', '--detach', '--quiet', dir, base]);
    if (files.length) await git(dir, ['checkout', head, '--', ...files]);
    const container =
      o.sandbox.mode === 'container'
        ? await containerExecutor(dir, o.sandbox, {
            ...(o.docker ? { docker: o.docker } : {}),
            ...(o.signal ? { signal: o.signal } : {}),
          })
        : null;
    const executor = container ?? hostExecutor(dir);
    try {
      const setup = container?.setup;
      if (setup && setup.exitCode !== 0)
        return {
          ok: false,
          ran: 0,
          failures: [],
          evidence: [],
          broken: `setup failed on the old code (exit ${setup.exitCode})`,
        };
      const out: Run = { ok: true, ran: 0, failures: [], evidence: [] };
      for (const cmd of o.commands.filter((c) => c.gate === 'D')) {
        if (evaluateGateCommand(cmd.argv).decision !== 'allow') continue; // the ordinary gate reports it
        const r = await executor.exec(cmd.argv, {
          timeoutMs: cmd.timeoutMs,
          ...(o.signal ? { signal: o.signal } : {}),
        });
        if (r.timedOut) out.broken = `${cmd.name} timed out on the old code`;
        const { counts } = await readTests(cmd, r.stdout, executor);
        out.ok &&= r.exitCode === 0 && !counts?.failed;
        out.ran += counts ? counts.total - counts.skipped : 1;
        out.failures.push(...(counts?.failures ?? []), ...failuresFromOutput(`${r.stdout}\n${r.stderr}`));
        out.evidence.push({
          name: `${cmd.name} (old code)`,
          argv: cmd.argv,
          exitCode: r.exitCode,
          durationMs: r.durationMs,
          timedOut: r.timedOut,
          stdoutTail: redactSecrets(tail(r.stdout, 3000)),
          stderrTail: redactSecrets(tail(r.stderr, 2000)),
          ...(counts ? { tests: counts } : {}),
        });
      }
      return out;
    } finally {
      await executor.close();
    }
  } finally {
    await git(repoPath, ['worktree', 'remove', '--force', dir]).catch(() => undefined);
    await rm(parent, { recursive: true, force: true });
  }
}

/**
 * Gate D for workflows that make a promise about the old code. The tests a change adds or edits run
 * against the code as it was: a bug fix whose test already passed there proves nothing, and a
 * refactoring whose test fails there has changed behaviour.
 */
export async function oldCodeGate(o: OldCodeOptions): Promise<GateResult> {
  const result = (
    status: GateResult['status'],
    text: string,
    evidence: CommandEvidence[] = [],
  ): GateResult => ({
    gate: 'D',
    status,
    summary: `testing — ${text}`,
    blocking: status === 'FAILED',
    evidence,
  });
  const { repoPath, base, head } = o.change;
  const [before, after] = await Promise.all([readTree(repoPath, base), readTree(repoPath, head)]);
  const files = changedPaths(before, after).filter((p) => isTestFile(p) && after.has(p));
  if (!files.length && o.expect === 'fails')
    return result('FAILED', 'no test shows the bug: add one that fails on the old code');

  let run: Run;
  try {
    run = await runOnOldCode(o, files);
  } catch (e) {
    // Like any gate that cannot run: an infrastructure problem, not a defect to repair.
    return {
      ...result('FAILED', `the old code could not be tested: ${(e as Error).message}`),
      unavailable: true,
    };
  }
  if (run.broken) return result('FAILED', run.broken, run.evidence);

  if (o.expect === 'passes')
    return run.ok && run.ran > 0
      ? result(
          'PASSED',
          `behaviour unchanged: the same tests pass on the old code (${run.ran} ran${files.length ? `, ${files.length} test file${files.length === 1 ? '' : 's'} added or changed` : ''})`,
          run.evidence,
        )
      : result(
          'FAILED',
          run.ran
            ? `behaviour changed: a test of this change fails on the old code${run.failures.length ? ` (${run.failures.slice(0, 10).join(', ')})` : ''}`
            : 'no test ran on the old code, so unchanged behaviour is not shown',
          run.evidence,
        );

  if (run.ok)
    return result(
      'FAILED',
      'the new tests pass on the old code, so they do not show the bug. Write a test that fails without the fix',
      run.evidence,
    );
  // It failed. Because of the new test, or was something broken before?
  const contents = await readBlobs(
    repoPath,
    files.map((f) => after.get(f)!.oid),
  );
  const own = files.flatMap((f) => testCases(f, contents.get(after.get(f)!.oid)!).map((t) => t.name));
  const shown = [...new Set(run.failures)].filter((f) =>
    own.some((n) => f === n || f.endsWith(n.split(' > ').at(-1)!) || n.endsWith(f)),
  );
  if (shown.length)
    return result(
      'PASSED',
      `the bug is shown on the old code by: ${shown.slice(0, 5).join(', ')}`,
      run.evidence,
    );
  let plain: Run;
  try {
    plain = await runOnOldCode(o, []);
  } catch (e) {
    return {
      ...result('FAILED', `the old code could not be tested: ${(e as Error).message}`),
      unavailable: true,
    };
  }
  if (!plain.ok)
    return result(
      'FAILED',
      'the tests already failed on the old code without the new test, so it is not clear that the new test shows the bug',
      [...run.evidence, ...plain.evidence],
    );
  return result(
    'WARNING',
    'the test run fails on the old code only with the new tests, but not inside a test that can be named (for example, the file does not load there). Check that it shows the bug',
    run.evidence,
  );
}

/** Images scanned in a whole commit; one that is not scanned is named in the notes. */
const MAX_IMAGES = 25;

/** Everything the scanners report on one commit, the same finding counted once. */
export async function scanCommit(
  source: { repoPath: string; sha: string },
  opts: ScanOptions & { cacheDir: string; buildImages?: boolean },
  only?: ScannerFinding['scan'],
): Promise<{
  findings: ScannerFinding[];
  problems: Array<{ scan: ScannerFinding['scan']; reason: string }>;
  notes: string[];
  /** What was left out on purpose. */
  remarks: string[];
}> {
  const range = { repoPath: source.repoPath, base: EMPTY_TREE, head: source.sha };
  const scans = [
    ['dependencies', () => scanDependencies(range, opts)],
    ['staticAnalysis', () => scanCode(range, opts)],
    ['infrastructure', () => scanInfrastructure(range, { ...opts, maxImages: MAX_IMAGES })],
  ] as const;
  const out: Awaited<ReturnType<typeof scanCommit>> = { findings: [], problems: [], notes: [], remarks: [] };
  for (const [scan, run] of scans) {
    if (only && scan !== only) continue;
    const r = await run();
    if (r.status === 'unavailable') out.problems.push({ scan, reason: r.reason ?? 'did not run' });
    out.notes.push(...r.notes);
    out.remarks.push(...(r.remarks ?? []));
    const grouped = new Map<string, ScanFinding & { count: number }>();
    for (const f of r.introduced) {
      const key = `${f.id}\0${f.subject}`;
      const seen = grouped.get(key);
      if (seen) seen.count++;
      else grouped.set(key, { ...f, count: 1 });
    }
    for (const { place: _, ...f } of grouped.values()) {
      const same = [...grouped.values()].filter((x) => x.id === f.id);
      out.findings.push({
        ...f,
        scan,
        files: f.files ?? (scan === 'dependencies' ? [] : [f.subject]),
        detail: redactSecrets(f.detail).slice(0, 2_000),
        elsewhere: same.filter((x) => x.subject !== f.subject).map((x) => x.subject),
        total: same.reduce((n, x) => n + x.count, 0),
      });
    }
  }
  return out;
}

/**
 * Gate E for a security patch: the finding it was made for is gone (or, in a file with several, fewer).
 * It must not only have moved: another tag of the image, another file, another package with the same
 * problem is the same problem. What the change put out of the scanner's reach (an image named by a build
 * argument or beyond the limit, a file too large to read) is not known to be fixed.
 */
export async function findingGoneGate(
  finding: ScannerFinding,
  source: { repoPath: string; base: string; sha: string },
  opts: ScanOptions & { cacheDir: string; buildImages?: boolean },
): Promise<GateResult> {
  const scan = await scanCommit(source, opts, finding.scan);
  let problem = scan.problems[0]?.reason;
  if (!problem && scan.notes.length) {
    const before = await scanCommit({ ...source, sha: source.base }, opts, finding.scan);
    const hidden = scan.notes.filter((n) => !before.notes.includes(n));
    problem =
      before.problems[0]?.reason ??
      (hidden.length ? `since this change, ${hidden.slice(0, 5).join('; ')}` : undefined);
  }
  const base = { gate: 'E' as const, evidence: [] };
  if (problem)
    return {
      ...base,
      status: 'FAILED',
      blocking: true,
      unavailable: true,
      summary: `security — could not check that ${finding.id} is gone: ${problem}`,
    };
  const same = scan.findings.filter((f) => f.id === finding.id);
  const left = same.find((f) => f.subject === finding.subject)?.count ?? 0;
  const moved = same
    .map((f) => f.subject)
    .filter((s) => s !== finding.subject && !finding.elsewhere.includes(s));
  const total = same.reduce((n, f) => n + f.count, 0);
  const fixed = left < finding.count && !moved.length && total < finding.total;
  return {
    ...base,
    status: fixed ? 'PASSED' : 'FAILED',
    blocking: !fixed,
    summary: fixed
      ? `security — ${finding.id} in ${finding.subject} is gone${left ? ` (${left} of ${finding.count} places left)` : ''}`
      : `security — ${finding.id} is still reported${
          moved.length
            ? ` in ${moved.slice(0, 5).join(', ')}, which did not have it before`
            : left >= finding.count
              ? ` in ${finding.subject}`
              : ', as often as before'
        }`,
  };
}
