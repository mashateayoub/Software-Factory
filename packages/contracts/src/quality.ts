import { z } from 'zod';

/*
 * A project's quality policy (ADR 0021): the kinds of test it needs, its architecture rules, and how
 * strict the risk policy is. Schemas for updates have no inner defaults: a section that is sent
 * replaces the old one completely, and one that is not sent stays.
 */

export const TestTypeSchema = z.enum([
  'unit',
  'integration',
  'end-to-end',
  'contract',
  'migration',
  'security',
  'performance',
  'accessibility',
  'smoke',
]);
export type TestType = z.infer<typeof TestTypeSchema>;

/** Where a gate command leaves machine-readable results, relative to the repository. */
const RelativePathSchema = z
  .string()
  .min(1)
  .max(300)
  .refine((p) => !p.startsWith('/') && !p.split('/').includes('..') && !p.includes('\0'), {
    message: 'must be a path inside the repository',
  });
export const TestReportSchema = z.object({
  format: z.enum(['junit', 'vitest-json', 'playwright-json']),
  path: RelativePathSchema,
});
export type TestReport = z.infer<typeof TestReportSchema>;

export const TestMatrixEntrySchema = z.object({
  type: TestTypeSchema,
  /** Why this project needs (or does not need) it. */
  reason: z.string().min(1).max(500),
  required: z.boolean(),
});
export type TestMatrixEntry = z.infer<typeof TestMatrixEntrySchema>;

const Globs = z.array(z.string().min(1).max(200)).min(1).max(50);
const RuleBase = {
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/, 'lower-case letters, digits and dashes'),
  /** The decision behind the rule, shown when it is broken. */
  reason: z.string().min(1).max(500),
};
/**
 * Targets are repository paths, or `npm:<package>` for packages from outside.
 * - forbid: files in `from` must not import `to`;
 * - only: files in `from` may import only `to` (and each other);
 * - entry: from outside, `area` may be imported only through `entry`;
 * - no-cycles: no import cycles among the files in `within`.
 */
export const ArchitectureRuleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('forbid'), ...RuleBase, from: Globs, to: Globs }),
  z.object({ kind: z.literal('only'), ...RuleBase, from: Globs, to: Globs }),
  z.object({ kind: z.literal('entry'), ...RuleBase, area: z.string().min(1).max(200), entry: Globs }),
  z.object({ kind: z.literal('no-cycles'), ...RuleBase, within: Globs }),
]);
export type ArchitectureRule = z.infer<typeof ArchitectureRuleSchema>;

export const ArchitecturePolicySchema = z.object({
  mode: z.enum(['off', 'warn', 'block']),
  rules: z
    .array(ArchitectureRuleSchema)
    .max(100)
    .refine((rs) => new Set(rs.map((r) => r.id)).size === rs.length, { message: 'rule ids must be unique' }),
});
export type ArchitecturePolicy = z.infer<typeof ArchitecturePolicySchema>;

export const TestPolicySchema = z.object({
  matrix: z.array(TestMatrixEntrySchema).max(20),
  /** Removed, skipped or weakened tests: block until a person accepts them, only warn, or ignore. */
  weakened: z.enum(['off', 'warn', 'block']),
});
export type TestPolicy = z.infer<typeof TestPolicySchema>;

export const ScanKindSchema = z.enum(['dependencies', 'staticAnalysis', 'infrastructure']);
export type ScanKind = z.infer<typeof ScanKindSchema>;

export const RiskRequirementSchema = z.object({
  /** Test types that must have a gate command. */
  tests: z.array(TestTypeSchema),
  /** Scanners that must be set to block. */
  scans: z.array(ScanKindSchema),
  /** A plan with a rollback, approved by a person before any agent starts. */
  operationalPlan: z.boolean(),
});
export type RiskRequirement = z.infer<typeof RiskRequirementSchema>;

export const RiskPolicySchema = z.object({
  /** advise: show what is missing to the approver; enforce: do not start the task. */
  mode: z.enum(['advise', 'enforce']),
  /** Requirements added to the factory's own for each level. They can only add, never remove. */
  extra: z.object({
    low: RiskRequirementSchema,
    medium: RiskRequirementSchema,
    high: RiskRequirementSchema,
    critical: RiskRequirementSchema,
  }),
});
export type RiskPolicy = z.infer<typeof RiskPolicySchema>;

export const NO_REQUIREMENT: RiskRequirement = { tests: [], scans: [], operationalPlan: false };
export const NO_EXTRA: RiskPolicy['extra'] = {
  low: NO_REQUIREMENT,
  medium: NO_REQUIREMENT,
  high: NO_REQUIREMENT,
  critical: NO_REQUIREMENT,
};

export const QualitySchema = z.object({
  architecture: ArchitecturePolicySchema,
  tests: TestPolicySchema,
  risk: RiskPolicySchema,
});
export type Quality = z.infer<typeof QualitySchema>;

/** New projects enforce the policy. */
export const DEFAULT_QUALITY: Quality = {
  architecture: { mode: 'block', rules: [] },
  tests: { matrix: [], weakened: 'block' },
  risk: { mode: 'enforce', extra: NO_EXTRA },
};
/** Projects from before the policy existed: they are told what is missing, and nothing that worked stops. */
export const LEGACY_QUALITY: Quality = {
  architecture: { mode: 'off', rules: [] },
  tests: { matrix: [], weakened: 'warn' },
  risk: { mode: 'advise', extra: NO_EXTRA },
};

/** What a critical change needs before it may run. */
export const OperationalPlanInputSchema = z.object({
  steps: z.string().trim().min(1).max(10_000),
  rollback: z.string().trim().min(1).max(10_000),
  verification: z.string().trim().min(1).max(10_000),
});
/** Approving names the plan that was read: one that replaced it meanwhile needs its own approval. */
export const OperationalPlanApprovalSchema = z.object({ plan: z.uuid() });
export interface OperationalPlan extends z.infer<typeof OperationalPlanInputSchema> {
  /** New with every change. */
  id: string;
  attachedBy: string;
  attachedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
}
