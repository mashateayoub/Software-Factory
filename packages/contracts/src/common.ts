import { z } from 'zod';

export const IdSchema = z.string().min(1).max(128);
export const ProviderIdSchema = z.enum(['codex', 'claude-code', 'mock']);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const AgentRoleSchema = z.enum([
  'product-manager',
  'business-analyst',
  'solution-architect',
  'architecture-reviewer',
  'technical-lead',
  'backend-engineer',
  'frontend-engineer',
  'qa-engineer',
  'independent-reviewer',
  'security-engineer',
  'technical-writer',
]);
export type AgentRole = z.infer<typeof AgentRoleSchema>;

export const RiskLevelSchema = z.enum(['low', 'medium', 'high', 'critical']);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const AutonomyLevelSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);
export type AutonomyLevel = z.infer<typeof AutonomyLevelSchema>;

/** Usage numbers are never fabricated: absent provider data is reported as `unknown`. */
export const UsageSchema = z.object({
  source: z.enum(['reported', 'estimated', 'unknown']),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  cachedInputTokens: z.number().int().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  model: z.string().optional(),
});
export type Usage = z.infer<typeof UsageSchema>;

export const UNKNOWN_USAGE: Usage = { source: 'unknown' };
