import { describe, expect, it } from 'vitest';
import type { ReleaseEntry, ReleaseEvidence } from '@factory/contracts';
import {
  changelog,
  destructiveStatements,
  isMigration,
  isNewer,
  proposeVersion,
  releaseBlockers,
  releaseReadiness,
  rollbackPlan,
} from '@factory/domain';

const entry = (o: Partial<ReleaseEntry>): ReleaseEntry => ({
  commit: 'a'.repeat(40),
  subject: 's',
  taskId: null,
  taskKey: null,
  kind: null,
  reviewed: true,
  approvedBy: 'me',
  requirementIds: [],
  ...o,
});

describe('versions', () => {
  it('follow what changed, with the reason', () => {
    const feature = { kind: 'feature', subject: 'Add search' };
    const fix = { kind: 'fix', subject: 'Fix it' };
    expect(proposeVersion(null, [fix]).version).toBe('0.1.0');
    expect(proposeVersion('1.2.3', [fix])).toMatchObject({ version: '1.2.4' });
    expect(proposeVersion('1.2.3', [fix, feature])).toEqual({
      version: '1.3.0',
      reason: 'new behaviour: Add search',
    });
    expect(proposeVersion('1.2.3', [{ kind: null, subject: 'feat!: new API' }]).version).toBe('2.0.0');
    expect(proposeVersion('0.2.3', [{ kind: 'fix', subject: 'x', body: 'BREAKING CHANGE: y' }]).version).toBe(
      '0.3.0',
    );
    expect([isNewer('1.10.0', '1.9.9'), isNewer('1.0.0', '1.0.0'), isNewer('1.0.0', '1.0.1')]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe('changelog', () => {
  it('lists each task once by kind, then other commits, always the same', () => {
    const entries = [
      entry({
        subject: 'TASK-001: Add search (run 1, cycle 0)',
        taskKey: 'TASK-001',
        kind: 'feature',
        requirementIds: ['FR-1'],
      }),
      entry({ subject: 'TASK-001: Add search (run 1, cycle 1)', taskKey: 'TASK-001', kind: 'feature' }),
      entry({ subject: 'TASK-002: Fix dates (run 1, cycle 0)', taskKey: 'TASK-002', kind: 'fix' }),
      entry({ subject: 'by hand', commit: 'b'.repeat(40) }),
    ];
    expect(changelog('1.1.0', entries)).toBe(
      '## 1.1.0\n\n### Added and changed\n\n- Add search (TASK-001, FR-1)\n\n### Fixed\n\n- Fix dates (TASK-002)\n\n### Other commits\n\n- by hand (bbbbbbbbbb)',
    );
    expect(changelog('1.1.0', entries)).toBe(changelog('1.1.0', [...entries]));
  });
});

describe('migrations and rollback', () => {
  it('finds what cannot be undone, ignoring comments', () => {
    expect(destructiveStatements('CREATE TABLE a (id int); -- DROP TABLE b')).toEqual([]);
    expect(destructiveStatements('ALTER TABLE a DROP COLUMN b; TRUNCATE c;')).toEqual([
      'drops a column',
      'empties a table',
    ]);
    expect(isMigration('prisma/migrations/1/migration.sql')).toBe(true);
    expect(isMigration('src/migrations.ts')).toBe(false);
    expect(rollbackPlan('1.1.0', '1.0.0', [])).toContain('The database is not changed');
    expect(rollbackPlan('1.1.0', '1.0.0', [{ path: 'm.sql', destructive: ['drops a column'] }])).toContain(
      'Take a backup',
    );
    expect(rollbackPlan('0.1.0', null, [])).toContain('no earlier release');
  });
});

describe('readiness', () => {
  const evidence = (o: Partial<ReleaseEvidence> = {}): ReleaseEvidence => ({
    entries: [entry({})],
    gates: [
      { gate: 'D', status: 'PASSED', summary: 'ok', blocking: false },
      { gate: 'E', status: 'PASSED', summary: 'ok', blocking: false },
    ],
    build: null,
    migrations: [],
    versionReason: 'r',
    ...o,
  });
  const release = {
    version: '1.0.0',
    previousVersion: null,
    rollback: 'stop it',
    artifacts: [{ name: 'sbom.cdx.json', path: '', sha256: '', bytes: 1 }],
  };
  const none = { artifacts: [], build: false, tests: true };
  const blockers = (e: ReleaseEvidence, r = release, x: Parameters<typeof releaseReadiness>[2] = none) =>
    releaseBlockers(releaseReadiness(r, e, x)).map((c) => c.check);
  it('names missing and failed evidence; commits made by hand are shown, not hidden', () => {
    expect(blockers(evidence())).toEqual([]);
    expect(
      blockers(evidence({ gates: [{ gate: 'D', status: 'FAILED', summary: 'x', blocking: true }] })),
    ).toEqual(['Tests']);
    expect(blockers(evidence(), release, { ...none, tests: false })).toEqual(['Tests']);
    expect(blockers(evidence(), { ...release, artifacts: [], rollback: ' ' })).toEqual([
      'Bill of materials',
      'Rollback plan',
    ]);
    expect(blockers(evidence(), release, { artifacts: ['dist'], build: true, tests: true })).toEqual([
      'Build',
    ]);
    const refused = releaseReadiness(
      release,
      evidence({
        build: {
          name: 'build',
          argv: ['make'],
          exitCode: null,
          durationMs: 0,
          timedOut: false,
          stdoutTail: '',
          stderrTail: 'first line\npolicy: "make" is not allowed\n',
        },
      }),
      { ...none, build: true },
    );
    expect(refused.find((c) => c.check === 'Build')).toMatchObject({
      status: 'failed',
      detail: 'the build failed: policy: "make" is not allowed',
    });
    const byHand = releaseReadiness(
      release,
      evidence({ entries: [entry({ reviewed: false, subject: 'quick fix' })] }),
      none,
    );
    expect(byHand.find((c) => c.check === 'Review and approval')).toMatchObject({
      status: 'note',
      detail: expect.stringContaining('quick fix'),
    });
  });
});
