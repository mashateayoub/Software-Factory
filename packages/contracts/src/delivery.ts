import { z } from 'zod';
import type { GateFinding } from './accepted-finding.js';
import { CommandEvidenceSchema } from './gates.js';

/* Releases and staging deployments (ADR 0023). */

const RelativePath = z
  .string()
  .min(1)
  .max(300)
  .refine((p) => !p.startsWith('/') && !p.split('/').includes('..') && !p.includes('\0'), {
    message: 'must be a path inside the repository',
  });

/** A place an approved release can be put. Production is out of reach on purpose: it is not built here. */
export const EnvironmentSchema = z.object({
  name: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,29}$/)
    .refine((n) => !/prod|live/.test(n), {
      message: 'production is not supported: use a staging or test environment',
    }),
  kind: z.literal('compose'),
  composeFile: RelativePath,
  /** Where the factory reaches the running application to check its health. */
  healthUrl: z.url({ protocol: /^https?$/ }),
  healthTimeoutMs: z.number().int().min(1_000).max(1_800_000),
  /** Docker context to deploy to (see `docker context ls`); empty for this machine. */
  dockerContext: z.string().regex(/^[\w.-]{0,100}$/),
  /** Absolute path of an env file on this machine. Passed to Docker; the factory never opens it. */
  envFile: z
    .string()
    .max(500)
    .refine((p) => p === '' || p.startsWith('/'), { message: 'must be an absolute path' }),
});
export type Environment = z.infer<typeof EnvironmentSchema>;

/** The name an artifact is kept under, without its folders. */
export const artifactFileName = (path: string) => path.replaceAll('/', '__');

export const DeliverySchema = z.object({
  /** Builds the artifacts, in the gate container, after its setup command; empty when there is nothing to build. */
  build: z.array(z.string().min(1)).max(50),
  artifacts: z
    .array(RelativePath)
    .max(20)
    .refine((a) => !a.includes('sbom.cdx.json'), {
      message: 'sbom.cdx.json is the bill of materials the factory makes: give yours another name',
    })
    .superRefine((paths, ctx) => {
      // A path becomes one file name, and a folder one archive: no two may end up as the same file.
      const taken = new Map<string, string>();
      for (const p of paths)
        for (const name of [artifactFileName(p), `${artifactFileName(p)}.tar`]) {
          const other = taken.get(name);
          if (other !== undefined)
            ctx.addIssue({
              code: 'custom',
              message: `${other} and ${p} would be kept as the same file ${name}: rename one`,
            });
          else taken.set(name, p);
        }
    }),
  environments: z
    .array(EnvironmentSchema)
    .max(10)
    .refine((es) => new Set(es.map((e) => e.name)).size === es.length, {
      message: 'environment names must be unique',
    }),
});
export type Delivery = z.infer<typeof DeliverySchema>;
export const DEFAULT_DELIVERY: Delivery = { build: [], artifacts: [], environments: [] };

/** PUBLISHING: approved, and its tag is being made. It can only be finished, not edited or rejected. */
export const ReleaseStateSchema = z.enum([
  'PREPARING',
  'REVIEW_PENDING',
  'PUBLISHING',
  'RELEASED',
  'REJECTED',
  'FAILED',
]);
export type ReleaseState = z.infer<typeof ReleaseStateSchema>;

export const VersionSchema = z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/, 'a version looks like 1.4.0');

export interface ReleaseArtifact {
  name: string;
  /** Path on this machine; its checksum is compared again before the release and every deployment. */
  path: string;
  sha256: string;
  bytes: number;
}
export interface ReleaseEntry {
  commit: string;
  subject: string;
  taskId: string | null;
  taskKey: string | null;
  kind: string | null;
  reviewed: boolean;
  approvedBy: string | null;
  requirementIds: string[];
}
export interface ReadinessCheck {
  check: string;
  /** missing: there is no evidence. Shown as such, and blocks when required. */
  status: 'ok' | 'failed' | 'missing' | 'note';
  required: boolean;
  detail: string;
}
export interface ReleaseEvidence {
  entries: ReleaseEntry[];
  gates: Array<{
    gate: string;
    status: string;
    summary: string;
    blocking: boolean;
    findings?: GateFinding[] | undefined;
  }>;
  build: z.infer<typeof CommandEvidenceSchema> | null;
  migrations: Array<{ path: string; destructive: string[] }>;
  versionReason: string;
}
export interface Release {
  id: string;
  projectId: string;
  version: string;
  previousVersion: string | null;
  state: ReleaseState;
  fromSha: string | null;
  sha: string;
  changelog: string;
  rollback: string;
  artifacts: ReleaseArtifact[];
  evidence: ReleaseEvidence | null;
  readiness: ReadinessCheck[];
  reason: string | null;
  createdBy: string;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const ReleaseCreateSchema = z.object({
  /** Leave out to have it proposed from what changed. */
  version: VersionSchema.optional(),
});
/** `updatedAt` of the release as it was read: an edit made since is not approved with it. */
export const ReleaseApprovalSchema = z.object({ seen: z.iso.datetime() });
export const ReleaseUpdateSchema = z.object({
  version: VersionSchema.optional(),
  rollback: z.string().trim().min(1).max(10_000).optional(),
});

export const DeploymentStateSchema = z.enum([
  'APPROVAL_PENDING',
  'DEPLOYING',
  'HEALTHY',
  'ROLLED_BACK',
  'FAILED',
  'REJECTED',
]);
export type DeploymentState = z.infer<typeof DeploymentStateSchema>;
export interface Deployment {
  id: string;
  projectId: string;
  releaseId: string;
  environment: string;
  /** The settings gate G checked. Others need a new request. */
  config: Environment;
  state: DeploymentState;
  /** Gate G, checked before anyone is asked to approve. */
  readiness: ReadinessCheck[];
  /** The release that was running and is restored if this one is unhealthy. */
  previousReleaseId: string | null;
  log: string;
  reason: string | null;
  requestedBy: string;
  decidedBy: string | null;
  decidedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
