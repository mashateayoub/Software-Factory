import { z } from 'zod';
import { AgentRoleSchema } from './common.js';
import { TaskKindSchema } from './task.js';

/**
 * Project knowledge given to agents as context:
 * - convention: how things are done here (style, structure, tooling);
 * - decision: an architectural or product decision agents must respect;
 * - skill: reusable instructions for a kind of work (e.g. "writing migrations");
 * - lesson: something learned from an outcome (captured by the factory, approved by a human).
 */
export const KnowledgeKindSchema = z.enum(['convention', 'decision', 'skill', 'lesson']);
export type KnowledgeKind = z.infer<typeof KnowledgeKindSchema>;

/**
 * Only `active` entries reach agents, until they expire. Factory-captured lessons start as `proposed`.
 * A `deleted` entry has lost its text, in every version; what remains says that it existed.
 */
export const KnowledgeStatusSchema = z.enum(['active', 'proposed', 'archived', 'deleted']);
export type KnowledgeStatus = z.infer<typeof KnowledgeStatusSchema>;

const KnowledgeFields = {
  kind: KnowledgeKindSchema,
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(4000),
  /** File globs this applies to; empty = the whole project. */
  appliesTo: z.array(z.string().min(1)).max(50),
  /** Agent roles this applies to; empty = every role. */
  roles: z.array(AgentRoleSchema),
  /** Task kinds this applies to; empty = every kind. */
  taskKinds: z.array(TaskKindSchema),
  tags: z.array(z.string().min(1).max(40)).max(20),
  /** From then on agents no longer get it. */
  expiresAt: z.iso.datetime().nullable(),
  /** A date to look at it again. It stays in use. */
  reviewAt: z.iso.datetime().nullable(),
};

export const KnowledgeCreateSchema = z.object({
  ...KnowledgeFields,
  appliesTo: KnowledgeFields.appliesTo.default([]),
  roles: KnowledgeFields.roles.default([]),
  taskKinds: KnowledgeFields.taskKinds.default([]),
  tags: KnowledgeFields.tags.default([]),
  expiresAt: KnowledgeFields.expiresAt.default(null),
  reviewAt: KnowledgeFields.reviewAt.default(null),
});
export type KnowledgeCreate = z.infer<typeof KnowledgeCreateSchema>;

/** PATCH body. Built from fields without defaults: a default inside .partial() would wipe unsent fields. */
export const KnowledgeUpdateSchema = z
  .object(KnowledgeFields)
  .partial()
  .extend({
    status: KnowledgeStatusSchema.exclude(['deleted']).optional(),
    /** Why it was changed; kept with the new version. */
    reason: z.string().trim().min(1).max(500).optional(),
    /** The version the editor saw: an edit of an older one is refused. */
    version: z.number().int().positive().optional(),
  });
export type KnowledgeUpdate = z.infer<typeof KnowledgeUpdateSchema>;

/** What an execution was given: recorded on the execution for traceability. */
export const ContextManifestSchema = z.array(
  z.object({
    source: z.enum(['knowledge', 'history', 'specification', 'code', 'document', 'operational-plan']),
    id: z.string(),
    title: z.string(),
    kind: z.string(),
    reason: z.string(),
    chars: z.number().int(),
    /** For knowledge: which version, to show the exact text later. */
    version: z.number().int().optional(),
  }),
);
export type ContextManifest = z.infer<typeof ContextManifestSchema>;
