import { z } from 'zod';

export const PromptStatusSchema = z.enum(['candidate', 'active', 'retired']);
/** candidate: never used by default; active: new runs use it; retired: was active once. */
export type PromptStatus = z.infer<typeof PromptStatusSchema>;

/** One immutable version of a template. Only its status ever changes. */
export interface PromptVersion {
  template: string;
  version: number;
  description: string;
  /** Names that appear in the content as {{name}}. */
  variables: string[];
  content: string;
  /** SHA-256 of the content. */
  checksum: string;
  author: string;
  status: PromptStatus;
  createdAt: string;
}

/** Which prompt text an execution was given. `version` is null for text fixed in the factory's code. */
export const PromptRefSchema = z.object({
  template: z.string(),
  version: z.number().int().nullable(),
  checksum: z.string(),
});
export type PromptRef = z.infer<typeof PromptRefSchema>;
