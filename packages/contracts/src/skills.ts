import { z } from 'zod';
import { AgentRoleSchema } from './common.js';
import { TaskKindSchema } from './task.js';

/*
 * A skill is checkable know-how for a kind of work (ADR 0025): one folder with a SKILL.md (a header in
 * YAML and the instructions in Markdown) and, if needed, supporting files and scripts. The same text
 * goes to every provider. Scripts are checks: the factory runs them in the gate sandbox.
 */

const FileName = z.string().regex(/^(?!\.)[\w.-]+(?:\/(?!\.)[\w.-]+)*$/, 'a path inside the skill folder');

export const SkillManifestSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z][a-z0-9-]{1,59}$/, 'lower-case letters, digits and dashes'),
    name: z.string().min(1).max(120),
    description: z.string().min(1).max(500),
    /** Raised with every change: the same version never has two texts. */
    version: z.number().int().positive(),
    /** When it applies. Empty lists mean always. */
    triggers: z.strictObject({
      roles: z.array(AgentRoleSchema).default([]),
      taskKinds: z.array(TaskKindSchema).default([]),
      paths: z.array(z.string().min(1).max(200)).max(50).default([]),
    }),
    inputs: z.string().min(1).max(500).describe('what must be known before starting'),
    outputs: z.string().min(1).max(500).describe('what exists afterwards'),
    tools: z.array(z.enum(['read-files', 'edit-files', 'run-commands'])).min(1),
    /** How its result is judged. */
    validation: z.array(z.string().min(1).max(300)).min(1).max(20),
    security: z.enum(['instructions-only', 'runs-scripts']),
    /** Checks run on each change the skill applies to, with the changed paths as arguments. */
    scripts: z
      .array(
        z.strictObject({
          name: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
          file: FileName,
          runtime: z.enum(['node', 'python3', 'sh']),
        }),
      )
      .max(5)
      .default([]),
    /** Supporting text given to the agent with the instructions. */
    files: z.array(FileName).max(10).default([]),
  })
  .superRefine((m, ctx) => {
    const declared = m.security === 'runs-scripts';
    if (declared !== m.scripts.length > 0)
      ctx.addIssue({
        code: 'custom',
        path: ['security'],
        message: declared
          ? 'runs-scripts is declared, but there is no script'
          : 'a skill with scripts must declare security: runs-scripts',
      });
  });
export type SkillManifest = z.infer<typeof SkillManifestSchema>;

export const SkillOriginSchema = z.enum(['factory', 'project']);
export type SkillOrigin = z.infer<typeof SkillOriginSchema>;

/** What a knowledge entry keeps of the skill it was imported from. */
export const ImportedSkillSchema = z.object({
  manifest: SkillManifestSchema,
  origin: SkillOriginSchema,
  checksum: z.string(),
  scripts: z.array(z.object({ file: z.string(), content: z.string() })),
});
export type ImportedSkill = z.infer<typeof ImportedSkillSchema>;

export const SkillImportSchema = z.object({
  id: z.string().min(1),
  origin: SkillOriginSchema,
  /** Of the text that was read: another one is refused. */
  checksum: z.string().optional(),
});
