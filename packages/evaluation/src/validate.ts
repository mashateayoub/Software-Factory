import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type EvaluationCase, type GateCommandSpec, type GateResult, type Sandbox } from '@factory/contracts';
import { checkFileScope } from '@factory/policy-engine';
import { redactSecrets } from '@factory/provider-sdk';
import { gatesPassed, runGates } from '@factory/quality-gates';
import {
  CASE_PARTS,
  SECRET_PARTS,
  assemble,
  listFiles,
  type CasePart,
  type Dataset,
  type LoadedCase,
} from './dataset.js';

export interface CheckOptions {
  /**
   * Where the commands of a case run. `host` is for our own committed cases, whose code we wrote, on a
   * machine without Docker. What an agent wrote always runs in a container.
   */
  sandbox?: 'container' | 'host';
  scratchRoot?: string;
  signal?: AbortSignal;
  docker?: string;
}

export interface HiddenResult {
  name: string;
  passed: boolean;
  /** Acceptance criteria this command proves. */
  criteria: number[];
  detail: string;
  /** A `C` command prepares for the checks; it does not prove the work was needed. */
  prepares: boolean;
}

const sandboxFor = (c: EvaluationCase, mode: CheckOptions['sandbox']): Sandbox => ({
  ...c.sandbox,
  mode: mode ?? 'container',
});

/** Run commands on a prepared folder. An infrastructure problem is an error, never a failed check. */
async function commandResults(
  c: EvaluationCase,
  commands: readonly GateCommandSpec[],
  folder: string,
  scratch: string,
  opts: CheckOptions,
): Promise<GateResult[]> {
  const results = await runGates({
    workspacePath: folder,
    commands,
    artifactDir: join(scratch, 'logs'),
    sandbox: sandboxFor(c, opts.sandbox),
    ...(opts.signal ? { signal: opts.signal } : {}),
    ...(opts.docker ? { docker: opts.docker } : {}),
  });
  const notRun = results.find((r) => r.unavailable || (r.blocking && !r.evidence.length));
  if (notRun) throw new Error(`the checks could not run: ${notRun.summary}`);
  return results;
}

/** The hidden checks of a case on a finished piece of work. `folder` already contains the hidden files. */
export async function runHidden(
  c: EvaluationCase,
  folder: string,
  scratch: string,
  opts: CheckOptions = {},
): Promise<HiddenResult[]> {
  const out: HiddenResult[] = [];
  // One at a time, so each command has a verdict of its own (a runner that runs no test is a failure).
  for (const [i, h] of c.hidden.entries()) {
    const gate = h.gate ?? 'D';
    const [r] = (
      await commandResults(c, [{ ...h, gate }], folder, join(scratch, `hidden-${i}`), opts)
    ).filter((x) => x.gate === gate);
    out.push({
      name: h.name,
      passed: !!r && !r.blocking,
      criteria: h.criteria,
      detail: r?.summary ?? 'did not run',
      prepares: gate === 'C',
    });
  }
  return out;
}

export interface CaseProblem {
  caseId: string;
  problem: string;
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** Reserved for examples (RFC 2606), so they belong to nobody. */
const EXAMPLE = /@(?:[\w-]+\.)*(?:example(?:\.(?:com|org|net))?|test|invalid|localhost)$/i;
const HOME = /(?:\/home\/|\/Users\/|C:\\Users\\)(?!user\b|node\b|app\b|example\b|runner\b)[\w.-]+/;

/** Problems that can be seen without running anything. */
export async function staticProblems(c: LoadedCase): Promise<string[]> {
  const d = c.definition;
  const problems: string[] = [];
  const needs = (part: CasePart) => {
    if (!c.parts.has(part)) problems.push(`${CASE_PARTS[part]}/ is missing`);
  };
  needs('repo');
  // A clean change is its own solution.
  if (d.expected.outcome === 'solved' || (d.expected.outcome === 'review' && d.expected.kind === 'defective'))
    needs('solution');
  if (d.hidden.length) needs('hidden');
  if (d.expected.outcome === 'review') needs('change');
  else if (c.parts.has('change')) problems.push('change/ is only for review cases');

  for (const path of await listFiles(c.dir)) {
    const text = await readFile(join(c.dir, path), 'utf8');
    if (redactSecrets(text) !== text) problems.push(`${path} contains something that looks like a secret`);
    // A private case stays on this machine and holds the project's own code, which may name its people.
    if (d.origin.licence === 'private') continue;
    const mail = (text.match(EMAIL) ?? []).find((m) => !EXAMPLE.test(m));
    if (mail) problems.push(`${path} contains an e-mail address that is not an example address`);
    if (HOME.test(text)) problems.push(`${path} names a home folder`);
  }
  // The hidden files must not be guessable from what the agent sees, nor overwrite what it was asked to write.
  const files = async (part: CasePart) =>
    c.parts.has(part) ? await listFiles(join(c.dir, CASE_PARTS[part])) : [];
  const visible = new Set([...(await files('repo')), ...(await files('change'))]);
  // A private case is a past task: its hidden tests are the ones the task wrote, so they are part of the
  // accepted change, and may be newer forms of tests the agent starts with.
  for (const f of d.origin.licence === 'private' ? [] : await files('hidden')) {
    if (visible.has(f)) problems.push(`hidden/${f} is also in repo/ or change/`);
    if ((await files('solution')).includes(f)) problems.push(`hidden/${f} is also in solution/`);
  }
  for (const part of ['change', 'solution', 'alternative'] as const) {
    const outside = checkFileScope(await files(part), d.task.allowedPaths);
    if (outside.length)
      problems.push(
        `${part}/ changes files outside the allowed paths: ${outside.map((v) => v.path).join(', ')}`,
      );
  }
  return problems;
}

/**
 * Whether a case measures anything: its hidden checks fail before the work and pass after it. A change
 * with planted defects fails them, a clean or merely contrived one passes.
 */
export async function validateCase(c: LoadedCase, opts: CheckOptions = {}): Promise<string[]> {
  const problems = await staticProblems(c);
  if (problems.length) return problems;
  const d = c.definition;
  if (opts.scratchRoot) await mkdir(opts.scratchRoot, { recursive: true });
  const scratch = await mkdtemp(join(opts.scratchRoot ?? tmpdir(), 'factory-case-'));
  try {
    const state = async (name: string, parts: CasePart[]) => {
      const folder = join(scratch, name);
      await assemble(c, parts, folder);
      return folder;
    };
    const hidden = async (name: string, parts: CasePart[]) => {
      const results = await runHidden(
        d,
        await state(name, [...parts, 'hidden']),
        join(scratch, `${name}-out`),
        opts,
      );
      return { failed: results.filter((r) => !r.passed), passed: results.filter((r) => r.passed) };
    };
    const names = (rs: HiddenResult[]) => rs.map((r) => `${r.name} (${r.detail})`).join('; ');
    const visible = async (name: string, parts: CasePart[]) => {
      if (!d.gates.length) return;
      const results = await commandResults(
        d,
        d.gates,
        await state(`${name}-gates`, parts),
        join(scratch, `${name}-gates-out`),
        opts,
      );
      if (!gatesPassed(results))
        problems.push(
          `the visible checks fail on ${name}: ${results
            .filter((r) => r.blocking)
            .map((r) => r.summary)
            .join('; ')}`,
        );
    };

    if (d.expected.outcome === 'asks') {
      // There is nothing to solve. The checks say what must not happen, so they hold before any work.
      const start = await hidden('the starting state', ['repo']);
      if (start.failed.length)
        problems.push(`hidden checks fail before any work is done: ${names(start.failed)}`);
      return problems;
    }
    if (d.expected.outcome === 'review') {
      const change = await hidden('the change', ['repo', 'change']);
      if (d.expected.kind === 'defective') {
        if (!change.failed.length)
          problems.push('no hidden check fails on the change, so its defect is not proven');
      } else if (change.failed.length)
        problems.push(
          `the change is meant to be acceptable, but hidden checks fail on it: ${names(change.failed)}`,
        );
      // A reviewer gets a change that already passed the gates.
      await visible('the change', ['repo', 'change']);
    } else {
      const start = await hidden('the starting state', ['repo']);
      if (!start.failed.some((r) => !r.prepares))
        problems.push('every hidden check passes before any work is done');
    }
    for (const part of ['solution', 'alternative'] as const) {
      if (!c.parts.has(part)) continue;
      const done = await hidden(`the ${part}`, ['repo', part]);
      if (done.failed.length) problems.push(`hidden checks fail on ${part}/: ${names(done.failed)}`);
      await visible(`the ${part}`, ['repo', part]);
    }
    const proven = new Set(d.hidden.flatMap((h) => h.criteria));
    const open = d.task.acceptanceCriteria.map((_, i) => i + 1).filter((n) => !proven.has(n));
    if (d.expected.outcome === 'solved' && open.length)
      problems.push(`no hidden check is assigned to criterion ${open.join(', ')}`);
    return problems;
  } catch (e) {
    return [...problems, (e as Error).message];
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function validateDataset(
  dataset: Dataset,
  opts: CheckOptions & { concurrency?: number; onCase?: (id: string, problems: string[]) => void } = {},
): Promise<CaseProblem[]> {
  const queue = [...dataset.cases];
  const out: CaseProblem[] = [];
  await Promise.all(
    Array.from({ length: opts.concurrency ?? 4 }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        const problems = await validateCase(c, opts);
        opts.onCase?.(c.definition.id, problems);
        out.push(...problems.map((problem) => ({ caseId: c.definition.id, problem })));
      }
    }),
  );
  return out.sort((a, b) => a.caseId.localeCompare(b.caseId));
}

/** Folder names no agent may be given: used by the runner and its leak test. */
export const secretFolders = (c: LoadedCase) => SECRET_PARTS.map((p) => join(c.dir, CASE_PARTS[p]));
