import { z } from 'zod';
import { ProviderIdSchema } from './common.js';
import { ExecutionModeSchema } from './execution.js';

export const ProviderCapabilitiesSchema = z.object({
  provider: ProviderIdSchema,
  version: z.string().nullable(),
  installed: z.boolean(),
  streaming: z.boolean(),
  structuredOutput: z.boolean(),
  sessionResume: z.boolean(),
  sandboxModes: z.array(z.string()),
  budgetLimit: z.boolean(),
  toolAllowlist: z.boolean(),
  mcp: z.boolean(),
  supportsModes: z.array(ExecutionModeSchema),
});
export type ProviderCapabilities = z.infer<typeof ProviderCapabilitiesSchema>;

export const ProviderHealthSchema = z.object({
  provider: ProviderIdSchema,
  status: z.enum(['healthy', 'degraded', 'unavailable']),
  installed: z.boolean(),
  authenticated: z.boolean().nullable(),
  /** e.g. "chatgpt", "claude.ai", "api-key" — never a credential value. */
  authMethod: z.string().nullable(),
  version: z.string().nullable(),
  detail: z.string(),
  checkedAt: z.string(),
});
export type ProviderHealth = z.infer<typeof ProviderHealthSchema>;
