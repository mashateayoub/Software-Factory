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

/** Only `active` entries reach agents. Factory-captured lessons start as `proposed`. */
export const KnowledgeStatusSchema = z.enum(['active', 'proposed', 'archived']);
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
};

export const KnowledgeCreateSchema = z.object({
  ...KnowledgeFields,
  appliesTo: KnowledgeFields.appliesTo.default([]),
  roles: KnowledgeFields.roles.default([]),
  taskKinds: KnowledgeFields.taskKinds.default([]),
  tags: KnowledgeFields.tags.default([]),
});
export type KnowledgeCreate = z.infer<typeof KnowledgeCreateSchema>;

/** PATCH body. Built from fields without defaults: a default inside .partial() would wipe unsent fields. */
export const KnowledgeUpdateSchema = z
  .object(KnowledgeFields)
  .partial()
  .extend({ status: KnowledgeStatusSchema.optional() });
export type KnowledgeUpdate = z.infer<typeof KnowledgeUpdateSchema>;

/** What an execution was given: recorded on the execution for traceability. */
export const ContextManifestSchema = z.array(
  z.object({
    source: z.enum(['knowledge', 'history', 'specification', 'code', 'document']),
    id: z.string(),
    title: z.string(),
    kind: z.string(),
    reason: z.string(),
    chars: z.number().int(),
  }),
);
export type ContextManifest = z.infer<typeof ContextManifestSchema>;
