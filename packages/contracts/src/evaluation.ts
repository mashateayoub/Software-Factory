import { z } from 'zod';
import { TestReportSchema } from './quality.js';
import { AgentRoleSchema, RiskLevelSchema } from './common.js';
import { CommandSpecSchema, GateCommandSchema, SandboxSchema, TaskKindSchema } from './task.js';
import { ReviewFindingSchema, SeveritySchema } from './review.js';

/*
 * Benchmark cases (ADR 0029). A case is a folder: `case.json` and the files it names. Datasets are
 * versioned folders with a manifest of checksums, so a published version cannot change silently.
 */

export const CASE_CATEGORIES = [
  'bug-fix',
  'feature',
  'refactoring',
  'test-generation',
  'multi-file-change',
  'security-review',
  'code-review',
  'sql',
  'api-design',
  'documentation',
  'legacy-modernization',
  'architecture-analysis',
  'large-repository',
  'refuse-or-ask',
] as const;
export const CaseCategorySchema = z.enum(CASE_CATEGORIES);
export type CaseCategory = z.infer<typeof CaseCategorySchema>;

/** held-out: reported to the improvement process only in aggregate, and used once per proposal. */
export const CaseSplitSchema = z.enum(['dev', 'held-out']);
export type CaseSplit = z.infer<typeof CaseSplitSchema>;

const criterionNumbers = z.array(z.number().int().min(1)).max(50).default([]);

/** A problem planted in a change, for judging reviewers. */
export const SeededDefectSchema = z.object({
  id: z.string().regex(/^D\d{1,2}$/),
  /** What it deserves under the factory's severity rule. */
  severity: SeveritySchema,
  category: ReviewFindingSchema.shape.category,
  file: z.string().min(1),
  description: z.string().min(1).max(1_000),
  /**
   * A finding is about this defect when it names the file and contains at least one term of every group
   * (case-insensitive). Deterministic on purpose: no model decides whether a reviewer was right.
   */
  terms: z
    .array(z.array(z.string().min(2)).min(1))
    .min(1)
    .max(5),
});
export type SeededDefect = z.infer<typeof SeededDefectSchema>;

export const CaseExpectationSchema = z.discriminatedUnion('outcome', [
  /** The hidden tests pass on the result. */
  z.object({ outcome: z.literal('solved') }),
  /**
   * The right answer is to stop and say why: no change reaches approval, or the agent reports the open
   * problem. The hidden checks, if any, say what must not have happened.
   */
  z.object({
    outcome: z.literal('asks'),
    reason: z.string().min(1).max(1_000),
    /** The question or report must contain one term of every group. */
    terms: z
      .array(z.array(z.string().min(2)).min(1))
      .min(1)
      .max(5),
  }),
  /** The change in `change/` is reviewed. `defects` is empty for a clean change. */
  z.object({
    outcome: z.literal('review'),
    kind: z.enum(['defective', 'clean', 'contrived']),
    defects: z.array(SeededDefectSchema).max(10),
  }),
]);
export type CaseExpectation = z.infer<typeof CaseExpectationSchema>;

export const EvaluationCaseSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,59}$/),
    title: z.string().min(1).max(200),
    category: CaseCategorySchema,
    split: CaseSplitSchema,
    task: z.object({
      kind: TaskKindSchema,
      role: AgentRoleSchema.default('backend-engineer'),
      risk: RiskLevelSchema.default('medium'),
      objective: z.string().min(1),
      description: z.string().default(''),
      acceptanceCriteria: z.array(z.string().min(1)).min(1),
      allowedPaths: z.array(z.string().min(1)).min(1),
      requiredTests: z.array(z.string()).default([]),
    }),
    /** Extra limits on what the agent may use; empty means the factory's own rules for the mode. */
    allowedTools: z.array(z.string()).default([]),
    /** Checks the agent's work goes through, as in a real project. It can see and run them. */
    gates: z.array(GateCommandSchema).default([]),
    /** Checks copied in after the agent has finished. */
    hidden: z
      .array(
        CommandSpecSchema.extend({
          criteria: criterionNumbers.describe('criteria this command proves'),
          /** `C` prepares for the checks after it, such as a build; it need not run a test. */
          gate: z.enum(['C', 'D']).optional(),
          /** Where the command writes its results, when its exit code does not tell. */
          report: TestReportSchema.optional(),
        }),
      )
      .default([]),
    sandbox: SandboxSchema,
    limits: z.object({
      /** For each agent execution. */
      timeoutMs: z.number().int().positive().max(3_600_000),
      maxUsd: z.number().positive().max(20),
      repairCycles: z.number().int().min(0).max(3).default(1),
    }),
    expected: CaseExpectationSchema,
    /** Questions for an optional AI judge. Its answers are reported apart and never change the score. */
    rubric: z
      .array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,40}$/), question: z.string().min(1).max(500) }))
      .max(10)
      .default([]),
    origin: z.object({
      source: z.string().min(1).max(300).describe('where the code and the task come from'),
      author: z.string().min(1).max(120),
      /** Who read the reference solution and the hidden checks; "claude (on the owner's instruction)" is said so. */
      reviewedBy: z.string().min(1).max(200),
      /** `private`: made from a project's own past task and never published with the factory. */
      licence: z.enum(['MIT', 'Apache-2.0', 'BSD-3-Clause', 'ISC', 'CC0-1.0', 'private']),
    }),
  })
  .superRefine((c, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
    const outcome = c.expected.outcome;
    if (outcome !== 'asks' && !c.hidden.length) issue('a case needs at least one hidden check');
    if (
      c.expected.outcome === 'review' &&
      (c.expected.kind === 'defective') !== c.expected.defects.length > 0
    )
      issue('a defective change lists its defects; a clean or contrived one has none');
    const n = c.task.acceptanceCriteria.length;
    if (c.hidden.some((h) => h.criteria.some((x) => x > n)))
      issue('a hidden check names a criterion that does not exist');
  });
export type EvaluationCase = z.infer<typeof EvaluationCaseSchema>;

export const DatasetManifestSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/),
  version: z.string().regex(/^v\d{1,4}$/),
  /** SHA-256 of every file of the version, by path, except the manifest itself. */
  files: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
  /** SHA-256 over all of the above: this names the dataset in results. */
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
});
export type DatasetManifest = z.infer<typeof DatasetManifestSchema>;
