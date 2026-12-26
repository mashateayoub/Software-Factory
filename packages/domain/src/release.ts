import type { ReadinessCheck, Release, ReleaseEntry, ReleaseEvidence } from '@factory/contracts';

type Level = 'major' | 'minor' | 'patch';
const parts = (v: string) => v.split('.').map(Number) as [number, number, number];

/** The next version from what changed, with the reason. A person can choose another one. */
export function proposeVersion(
  previous: string | null,
  entries: ReadonlyArray<Pick<ReleaseEntry, 'kind' | 'subject'> & { body?: string }>,
): { version: string; reason: string } {
  if (!previous) return { version: '0.1.0', reason: 'first release' };
  const breaking = entries.find(
    (e) => /^\w+(?:\([^)]*\))?!:/.test(e.subject) || /^BREAKING[ -]CHANGE:/m.test(e.body ?? ''),
  );
  const feature = entries.find((e) => e.kind === 'feature' || /^feat(?:\([^)]*\))?:/.test(e.subject));
  const [major, minor, patch] = parts(previous);
  const level: Level = breaking ? (major === 0 ? 'minor' : 'major') : feature ? 'minor' : 'patch';
  return {
    version:
      level === 'major'
        ? `${major + 1}.0.0`
        : level === 'minor'
          ? `${major}.${minor + 1}.0`
          : `${major}.${minor}.${patch + 1}`,
    reason: breaking
      ? `breaking change: ${breaking.subject}`
      : feature
        ? `new behaviour: ${feature.subject}`
        : 'only fixes and internal changes',
  };
}
export const isNewer = (version: string, than: string) => {
  const [a, b] = [parts(version), parts(than)];
  return a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];
};

const GROUPS: Array<[title: string, kinds: string[]]> = [
  ['Added and changed', ['feature']],
  ['Fixed', ['fix']],
  ['Security', ['security']],
  ['Documentation', ['docs']],
  ['Internal', ['refactor', 'test']],
];
const title = (e: ReleaseEntry) =>
  e.subject.replace(/^TASK-\d+: /, '').replace(/ \(run \d+, cycle \d+\)$/, '');

/** Made only from the commits, in their order: the same range always gives the same text. */
export function changelog(version: string, entries: readonly ReleaseEntry[]): string {
  const lines: string[] = [`## ${version}`];
  const line = (e: ReleaseEntry, key: string) =>
    `- ${title(e)} (${key}${e.requirementIds.length ? `, ${e.requirementIds.join(', ')}` : ''})`;
  const seen = new Set<string>();
  // A task may have several commits (repairs, a merge): it is one entry.
  const tasks = entries.filter((e) => e.taskKey && !seen.has(e.taskKey) && seen.add(e.taskKey));
  for (const [heading, kinds] of GROUPS) {
    const own = tasks.filter((e) => kinds.includes(e.kind ?? ''));
    if (own.length) lines.push('', `### ${heading}`, '', ...own.map((e) => line(e, e.taskKey!)));
  }
  const other = entries.filter((e) => !e.taskKey);
  if (other.length)
    lines.push('', '### Other commits', '', ...other.map((e) => line(e, e.commit.slice(0, 10))));
  if (!entries.length) lines.push('', 'No changes.');
  return lines.join('\n');
}

const DESTRUCTIVE: Array<[RegExp, string]> = [
  [/\bDROP\s+(?:TABLE|SCHEMA|DATABASE|TYPE|VIEW)\b/i, 'drops a table, type or schema'],
  [/\bDROP\s+COLUMN\b/i, 'drops a column'],
  [/\bTRUNCATE\b/i, 'empties a table'],
  [/\bDELETE\s+FROM\b/i, 'deletes rows'],
  [/\bALTER\s+COLUMN\s+\S+\s+(?:SET\s+DATA\s+)?TYPE\b/i, 'changes the type of a column'],
  [/\bRENAME\s+(?:COLUMN|TO)\b/i, 'renames a column or table'],
  [/\b(?:drop_table|drop_column|remove_column|RemoveField|DeleteModel)\b/, 'removes data in a migration'],
];
export const isMigration = (path: string) =>
  /(?:^|\/)(?:migrations|alembic\/versions|db\/migrate)\//.test(path) && /\.(?:sql|py|ts|js|rb)$/.test(path);
/** What in a migration cannot be undone by deploying the old version. */
export const destructiveStatements = (text: string) => {
  const code = text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '');
  return DESTRUCTIVE.filter(([re]) => re.test(code)).map(([, what]) => what);
};

/** The plan to undo a release, written from facts. A person can replace it. */
export function rollbackPlan(
  version: string,
  previous: string | null,
  migrations: ReleaseEvidence['migrations'],
): string {
  const lost = migrations.filter((m) => m.destructive.length);
  return [
    previous
      ? `Deploy ${previous} again: its tag and artifacts are kept.`
      : `There is no earlier release to go back to: stop ${version} and fix it forward.`,
    migrations.length === 0
      ? 'The database is not changed by this release.'
      : lost.length
        ? `The database cannot simply go back: ${lost.map((m) => `${m.path} ${m.destructive.join(' and ')}`).join('; ')}. Take a backup before deploying, and restore it to undo this release.`
        : `${migrations.length} migration${migrations.length === 1 ? ' adds' : 's add'} to the database and can stay in place when ${previous ?? 'the old version'} runs again.`,
  ].join('\n');
}

/** Every piece of evidence a release needs. What is not there is listed as missing. */
export function releaseReadiness(
  r: Pick<Release, 'artifacts' | 'rollback' | 'version' | 'previousVersion'>,
  e: ReleaseEvidence,
  expected: { artifacts: readonly string[]; build: boolean; tests: boolean },
): ReadinessCheck[] {
  const gate = (g: string) => e.gates.filter((x) => x.gate === g);
  const unreviewed = e.entries.filter((x) => !x.reviewed || !x.approvedBy);
  const missingArtifacts = expected.artifacts.filter((a) => !r.artifacts.some((x) => x.name === a));
  const check = (
    name: string,
    status: ReadinessCheck['status'],
    detail: string,
    required = true,
  ): ReadinessCheck => ({ check: name, status, detail, required });
  const gateCheck = (name: string, g: string): ReadinessCheck => {
    const rs = gate(g).filter((x) => x.status !== 'NOT_APPLICABLE');
    if (!rs.length) return check(name, 'missing', 'nothing is configured', false);
    const bad = rs.filter((x) => x.blocking);
    return bad.length
      ? check(name, 'failed', bad.map((x) => x.summary).join('; '))
      : check(
          name,
          rs.some((x) => x.status === 'WARNING') ? 'note' : 'ok',
          rs.map((x) => x.summary).join('; '),
        );
  };
  const buildError = e.build?.stderrTail.trim().split('\n').at(-1)?.slice(0, 300);
  return [
    check(
      'Changes',
      e.entries.length ? 'ok' : 'missing',
      `${e.entries.length} commit${e.entries.length === 1 ? '' : 's'}; ${e.versionReason}`,
    ),
    check(
      'Review and approval',
      unreviewed.length ? 'note' : 'ok',
      unreviewed.length
        ? `not reviewed and approved in the factory: ${unreviewed
            .slice(0, 5)
            .map((x) => `${x.commit.slice(0, 10)} ${x.subject}`)
            .join('; ')}${unreviewed.length > 5 ? ` and ${unreviewed.length - 5} more` : ''}`
        : 'every commit was reviewed and approved',
      false,
    ),
    gateCheck('Code checks', 'C'),
    expected.tests ? gateCheck('Tests', 'D') : check('Tests', 'missing', 'no test command is configured'),
    gateCheck('Security', 'E'),
    expected.build
      ? check(
          'Build',
          e.build?.exitCode === 0 && !missingArtifacts.length ? 'ok' : 'failed',
          e.build?.exitCode !== 0
            ? `the build failed${buildError ? `: ${buildError}` : ''}`
            : missingArtifacts.length
              ? `not produced: ${missingArtifacts.join(', ')}`
              : `${r.artifacts.length} artifact${r.artifacts.length === 1 ? '' : 's'} with checksums`,
        )
      : check('Build', 'note', 'no build is configured: the release is the source at its commit', false),
    r.artifacts.some((a) => a.name === 'sbom.cdx.json')
      ? check('Bill of materials', 'ok', 'CycloneDX, from the lockfiles')
      : check('Bill of materials', 'missing', 'it could not be produced'),
    check(
      'Database',
      e.migrations.some((m) => m.destructive.length) ? 'note' : 'ok',
      e.migrations.length
        ? e.migrations
            .map((m) => `${m.path}${m.destructive.length ? ` (${m.destructive.join(', ')})` : ''}`)
            .join('; ')
        : 'no migration',
      false,
    ),
    r.rollback.trim()
      ? check('Rollback plan', 'ok', r.rollback.split('\n')[0]!)
      : check('Rollback plan', 'missing', 'not written'),
  ];
}
export const releaseBlockers = (checks: readonly ReadinessCheck[]) =>
  checks.filter((c) => c.required && (c.status === 'failed' || c.status === 'missing'));
