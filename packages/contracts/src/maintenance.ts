import { z } from 'zod';
import { ScanKindSchema } from './quality.js';

/*
 * Text from outside (a document, an issue, a log) and the workflows that look after existing software
 * (ADR 0024). Such text is data: it is stored with its origin and checksum, and reaches agents marked
 * as untrusted.
 */

export const MAX_MATERIAL_CHARS = 60_000;
export const MAX_DOCUMENTS = 10;
/**
 * The largest request the API reads: every document at its longest, with each character written the
 * longest way JSON has (\u0000), and room for the rest of the request.
 */
export const MAX_REQUEST_BYTES = MAX_DOCUMENTS * MAX_MATERIAL_CHARS * 6 + 400_000;

/** Something a person handed in, as it was then. */
export const SourceMaterialSchema = z.object({
  /** S1, S2, … : how requirements and reports refer to it. */
  id: z.string().regex(/^S\d{1,3}$/),
  title: z.string().min(1).max(200),
  /** Where it came from: a file name, an address, or "typed". */
  origin: z.string().min(1).max(500),
  sha256: z.string(),
  content: z.string().max(MAX_MATERIAL_CHARS),
});
export type SourceMaterial = z.infer<typeof SourceMaterialSchema>;

export const DocumentInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(MAX_MATERIAL_CHARS),
});

export const WORKFLOW_IDS = [
  'bug-fix',
  'dependency-update',
  'security-patch',
  'refactoring',
  'incident-report',
] as const;
export const WorkflowIdSchema = z.enum(WORKFLOW_IDS);
export type WorkflowId = z.infer<typeof WorkflowIdSchema>;

/** A problem a scanner reported on the default branch. */
export const ScannerFindingSchema = z.object({
  scan: ScanKindSchema,
  /** Advisory or rule. */
  id: z.string().min(1).max(200),
  /** The package, or the file. */
  subject: z.string().min(1).max(500),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  detail: z.string().max(2_000),
  /** How many times it occurs; a fix has to bring this down. */
  count: z.number().int().positive(),
  /** The files that have to change; empty for a package, which the factory updates itself. */
  files: z.array(z.string()),
  /** Other packages, images or files with the same problem, and how often it occurs in all of them. */
  elsewhere: z.array(z.string()),
  total: z.number().int().positive(),
});
export type ScannerFinding = z.infer<typeof ScannerFindingSchema>;

export const PackageUpdateSchema = z.object({
  name: z.string().regex(/^(?:@[a-z0-9~][\w.~-]*\/)?[a-z0-9~][\w.~-]*$/i),
  /** An exact version. */
  to: z.string().regex(/^\d+\.\d+\.\d+$/),
});
export type PackageUpdate = z.infer<typeof PackageUpdateSchema>;

/** What a task records about the workflow that made it. */
export const TaskWorkflowSchema = z.object({
  id: WorkflowIdSchema,
  version: z.number().int().positive(),
  finding: ScannerFindingSchema.optional(),
  packages: z.array(PackageUpdateSchema.extend({ from: z.string() })).optional(),
});
export type TaskWorkflow = z.infer<typeof TaskWorkflowSchema>;

const Title = z.string().trim().min(1).max(200);
const Text = z.string().trim().min(1).max(10_000);
const Paths = z.array(z.string().min(1)).min(1).max(50);
export const MaintenanceInputSchema = z.discriminatedUnion('workflow', [
  z.object({
    workflow: z.literal('bug-fix'),
    title: Title,
    /** What happens, what should happen, and how to see it. */
    description: Text,
    allowedPaths: Paths,
    /** Stack traces, logs, a report from a user. */
    documents: z.array(DocumentInputSchema).max(MAX_DOCUMENTS).default([]),
  }),
  z.object({
    workflow: z.literal('dependency-update'),
    packages: z.array(PackageUpdateSchema).min(1).max(50),
  }),
  z.object({
    workflow: z.literal('security-patch'),
    finding: ScannerFindingSchema.pick({ scan: true, id: true, subject: true }),
    /** For a vulnerable package: the version that fixes it. */
    to: PackageUpdateSchema.shape.to.optional(),
    /** Files the fix may touch besides the one with the finding (tests, for example). */
    allowedPaths: z.array(z.string().min(1)).max(50).default([]),
  }),
  z.object({
    workflow: z.literal('refactoring'),
    title: Title,
    description: Text,
    allowedPaths: Paths,
  }),
  z.object({
    workflow: z.literal('incident-report'),
    title: Title,
    /** What a person knows: when, what was noticed, what was done. */
    description: Text,
    documents: z.array(DocumentInputSchema).min(1).max(10),
  }),
]);
export type MaintenanceInput = z.infer<typeof MaintenanceInputSchema>;

export interface OutdatedPackage {
  name: string;
  current: string;
  latest: string;
  kind: 'patch' | 'minor' | 'major';
  /** Packages that are released together belong in one update. */
  group: string;
}

export const InspectRepositorySchema = z.object({
  path: z.string().min(1).max(1_000),
  branch: z.string().min(1).max(200).optional(),
});

export const RepositoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(10_000).default(''),
  /** Absolute path of a folder that does not exist yet (or is empty). */
  path: z.string().min(1).max(1_000),
  template: z.enum(['node', 'typescript']).default('typescript'),
  defaultBranch: z
    .string()
    .regex(/^[\w][\w./-]{0,99}$/)
    .default('main'),
});
