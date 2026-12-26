import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QUALITY,
  NO_EXTRA,
  type OperationalPlan,
  type Quality,
  type RiskLevel,
  type Scanners,
} from '@factory/contracts';
import {
  mergedResults,
  planningFor,
  proposeTestMatrix,
  riskRequirement,
  uncoveredTestTypes,
  unmetRequirements,
} from '@factory/domain';

const setting = (mode: 'off' | 'warn' | 'block') => ({ mode, minSeverity: 'high' as const });
const scanners = (mode: 'off' | 'warn' | 'block'): Scanners => ({
  dependencies: setting(mode),
  staticAnalysis: setting(mode),
  infrastructure: setting(mode),
});
const plan = (approved: boolean): OperationalPlan => ({
  id: '1',
  steps: 's',
  rollback: 'r',
  verification: 'v',
  attachedBy: 'a',
  attachedAt: '',
  approvedBy: approved ? 'b' : null,
  approvedAt: approved ? 'now' : null,
});
const integration = [{ gate: 'D', type: 'integration' as const }];

describe('risk policy', () => {
  it.each<[RiskLevel, number, number]>([
    ['low', 0, 0],
    ['medium', 0, 0],
    ['high', 3, 0],
    ['critical', 4, 1],
  ])('%s risk: %i gaps in a bare project, %i in a configured one', (risk, bare, configured) => {
    const task = { risk, operationalPlan: null };
    expect(
      unmetRequirements(task, {
        quality: DEFAULT_QUALITY,
        scanners: scanners('off'),
        gates: [{ gate: 'D' }],
      }),
    ).toHaveLength(bare);
    expect(
      unmetRequirements(task, { quality: DEFAULT_QUALITY, scanners: scanners('block'), gates: integration }),
    ).toHaveLength(configured);
  });

  it('a warning is not enough, and a plan counts only once approved', () => {
    const p = { quality: DEFAULT_QUALITY, gates: integration };
    expect(
      unmetRequirements({ risk: 'high', operationalPlan: null }, { ...p, scanners: scanners('warn') }).map(
        (u) => u.code,
      ),
    ).toEqual(['scan', 'scan']);
    const critical = (x: OperationalPlan | null) =>
      unmetRequirements({ risk: 'critical', operationalPlan: x }, { ...p, scanners: scanners('block') });
    expect(critical(plan(false))[0]!.message).toContain('approved by a person');
    expect(critical(plan(true))).toEqual([]);
  });

  it('a project can only add requirements: nothing it can express removes one', () => {
    const none: Quality = { ...DEFAULT_QUALITY, risk: { mode: 'enforce', extra: NO_EXTRA } };
    expect(riskRequirement('high', none).tests).toContain('integration');
    const more: Quality = {
      ...none,
      risk: {
        mode: 'enforce',
        extra: {
          ...NO_EXTRA,
          high: { tests: ['end-to-end'], scans: ['infrastructure'], operationalPlan: true },
        },
      },
    };
    expect(riskRequirement('high', more)).toEqual({
      tests: ['integration', 'end-to-end'],
      scans: ['dependencies', 'staticAnalysis', 'infrastructure'],
      operationalPlan: true,
    });
  });
});

describe('test matrix from the stack', () => {
  const types = (files: Record<string, string>) => {
    const p = proposeTestMatrix(
      Object.entries(files).map(([path, text]) => ({ path, text })),
      Object.keys(files),
    );
    return { ...p, required: p.matrix.filter((m) => m.required).map((m) => m.type) };
  };
  it('a TypeScript web application with a database', () => {
    const r = types({
      'package.json': '{"dependencies":{"next":"1","@prisma/client":"1"},"devDependencies":{"vitest":"1"}}',
      'src/app.tsx': '',
      'prisma/migrations/1/migration.sql': '',
      'openapi.yaml': '',
    });
    expect(r).toMatchObject({ languages: ['TypeScript'], frameworks: ['next'] });
    expect(r.required).toEqual(['unit', 'integration', 'contract', 'migration', 'end-to-end']);
  });
  it('a Python API, a Go service and a small library', () => {
    expect(types({ 'requirements.txt': 'fastapi==1\nuvicorn\n', 'app.py': '' })).toMatchObject({
      languages: ['Python'],
      frameworks: ['fastapi'],
      required: ['unit', 'integration'],
    });
    expect(
      types({ 'go.mod': 'module x\nrequire github.com/gin-gonic/gin v1.9.0\n', 'main.go': '' }),
    ).toMatchObject({
      languages: ['Go'],
      required: ['unit', 'integration'],
    });
    expect(types({ 'package.json': '{"name":"notes"}', 'src/notes.js': '' })).toMatchObject({
      languages: ['JavaScript'],
      required: ['unit'],
    });
    expect(types({ 'package.json': '{ broken' }).required).toEqual(['unit']);
  });
  it('lists required types without a command', () => {
    const matrix = [
      { type: 'unit' as const, reason: 'r', required: true },
      { type: 'integration' as const, reason: 'r', required: true },
      { type: 'security' as const, reason: 'r', required: false },
    ];
    expect(uncoveredTestTypes(matrix, [{ gate: 'D', type: 'unit' }])).toEqual(['integration']);
  });
});

describe('how a task is planned', () => {
  const enforce: Quality = { ...DEFAULT_QUALITY, risk: { mode: 'enforce', extra: NO_EXTRA } };
  const advise: Quality = { ...DEFAULT_QUALITY, risk: { mode: 'advise', extra: NO_EXTRA } };

  it.each<[RiskLevel, string]>([
    ['low', 'none'],
    ['medium', 'none'],
    ['high', 'dual'],
    ['critical', 'dual'],
  ])('auto follows the risk: %s → %s', (risk, expected) =>
    expect(planningFor({ risk, planning: 'auto' }, enforce)).toBe(expected),
  );

  it('a choice counts, except below what an enforced policy needs', () => {
    expect(planningFor({ risk: 'high', planning: 'none' }, enforce)).toBe('none');
    expect(planningFor({ risk: 'low', planning: 'dual' }, enforce)).toBe('dual');
    expect(planningFor({ risk: 'critical', planning: 'single' }, enforce)).toBe('dual');
    expect(planningFor({ risk: 'critical', planning: 'single' }, advise)).toBe('single');
  });
});

describe('what tests merged results', () => {
  const project = (mode: 'local-merge' | 'pull-request', requiredChecks: string[], gates: string[]) =>
    mergedResults({ integration: { mode, requiredChecks }, gates: gates.map((gate) => ({ gate })) });

  it('says so, and says when nothing does', () => {
    expect(project('pull-request', ['quality'], [])).toEqual({
      tested: true,
      detail: 'tested by the pull request checks quality',
    });
    expect(project('pull-request', [], ['C', 'D'])).toMatchObject({
      tested: true,
      detail: expect.stringContaining('after each merge'),
    });
    expect(project('local-merge', [], ['D']).tested).toBe(true);
    expect(project('pull-request', [], ['C'])).toMatchObject({
      tested: false,
      detail: expect.stringContaining('nothing tests merged results'),
    });
    expect(project('local-merge', [], []).tested).toBe(false);
  });
});
