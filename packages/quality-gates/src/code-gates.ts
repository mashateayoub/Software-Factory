import {
  architectureViolations,
  changedPaths,
  indexCommit,
  introducedViolations,
  isTestFile,
  readBlobs,
  readTree,
  weakenedTests,
  type Tree,
  type WeakenedTest,
} from '@factory/code-index';
import type { ArchitecturePolicy, GateResult, TestPolicy } from '@factory/contracts';
import type { ChangeRange } from './scanners.js';

const MAX_LISTED = 10;
const list = (items: string[]) =>
  `${items.slice(0, MAX_LISTED).join('; ')}${items.length > MAX_LISTED ? `; and ${items.length - MAX_LISTED} more` : ''}`;

/** Gate C: the project's architecture rules, for what the change introduces. */
export async function architectureGate(
  policy: ArchitecturePolicy,
  change: ChangeRange,
): Promise<GateResult | null> {
  if (policy.mode === 'off' || !policy.rules.length) return null;
  const [base, head] = [
    await indexCommit(change.repoPath, change.base),
    await indexCommit(change.repoPath, change.head),
  ];
  const before = architectureViolations(base, policy.rules);
  const after = architectureViolations(head, policy.rules);
  const broken = introducedViolations(before, after);
  const old = after.length - broken.length;
  const reasons = new Map(policy.rules.map((r) => [r.id, r.reason]));
  const block = policy.mode === 'block' && broken.length > 0;
  return {
    gate: 'C',
    status: !broken.length ? 'PASSED' : block ? 'FAILED' : 'WARNING',
    summary: `architecture — ${
      broken.length
        ? list(broken.map((v) => `${v.file}:${v.line} ${v.message} [rule ${v.rule}: ${reasons.get(v.rule)}]`))
        : `${policy.rules.length} rule${policy.rules.length === 1 ? '' : 's'} respected`
    }${old > 0 ? `; ${old} older violation${old === 1 ? '' : 's'} not counted` : ''}`,
    blocking: block,
    evidence: [],
  };
}

const WEAKENED: Record<WeakenedTest['kind'], string> = {
  removed: 'was removed',
  skipped: 'is now skipped, always or under a condition',
  'fewer-assertions': 'checks less than before',
};

/** Gate D: tests a change removed, skipped or emptied. Only a person can accept that. */
export async function weakenedTestsGate(
  policy: Pick<TestPolicy, 'weakened'>,
  change: ChangeRange,
  accepted: readonly string[],
): Promise<{ result: GateResult; weakened: WeakenedTest[] } | null> {
  if (policy.weakened === 'off') return null;
  const [base, head] = await Promise.all([
    readTree(change.repoPath, change.base),
    readTree(change.repoPath, change.head),
  ]);
  const files = changedPaths(base, head).filter(isTestFile);
  if (!files.length) return null;
  const contents = await readBlobs(
    change.repoPath,
    files.flatMap((p) => [base.get(p)?.oid, head.get(p)?.oid].filter((x): x is string => !!x)),
  );
  const side = (t: Tree) =>
    files.flatMap((path) => (t.has(path) ? [{ path, text: contents.get(t.get(path)!.oid)! }] : []));
  const all = weakenedTests(side(base), side(head));
  if (!all.length) return null;
  const open = all.filter((w) => !accepted.includes(w.id));
  const block = policy.weakened === 'block' && open.length > 0;
  const describe = (ws: WeakenedTest[]) => list(ws.map((w) => `"${w.name}" ${WEAKENED[w.kind]} (${w.file})`));
  return {
    weakened: open,
    result: {
      gate: 'D',
      status: block ? 'APPROVAL_REQUIRED' : 'WARNING',
      summary: open.length
        ? `testing — tests weakened: ${describe(open)}. Restore them; if the behaviour is meant to change, a person has to accept this`
        : `testing — weakened tests accepted by a person: ${describe(all)}`,
      blocking: block,
      evidence: [],
    },
  };
}
