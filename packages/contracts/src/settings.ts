import { z } from 'zod';
import { ExecutionModeSchema } from './execution.js';

/** Audit scope for factory-wide events (settings), which belong to no project. */
export const FACTORY_SCOPE = 'factory';

/** Providers whose model and effort can be configured, and the effort levels each CLI accepts. */
export const EFFORT_LEVELS = {
  'claude-code': ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh'],
} as const;
export type ConfigurableProvider = keyof typeof EFFORT_LEVELS;
export const CONFIGURABLE_PROVIDERS = Object.keys(EFFORT_LEVELS) as ConfigurableProvider[];
export const EXECUTION_MODES = ExecutionModeSchema.options;

/** A model name as passed to `--model`: no spaces, quotes or leading dashes. */
export const ModelNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,99}$/, 'not a valid model name');

const choice = (provider: ConfigurableProvider) =>
  z
    .object({
      model: ModelNameSchema.optional(),
      effort: z.enum(EFFORT_LEVELS[provider]).optional(),
    })
    .strict();

const providerSettings = (provider: ConfigurableProvider) =>
  choice(provider)
    .extend({
      /** Overrides for one execution mode; what a mode leaves unset comes from the provider level. */
      modes: z.partialRecord(ExecutionModeSchema, choice(provider)).optional(),
    })
    .strict();

/** Model and effort per provider, optionally per execution mode. Unset means the next level down. */
export const ModelSettingsSchema = z
  .object({
    'claude-code': providerSettings('claude-code').optional(),
    codex: providerSettings('codex').optional(),
  })
  .strict();
export type ModelSettings = z.infer<typeof ModelSettingsSchema>;

export interface ModelChoice {
  model?: string;
  effort?: string;
}

/**
 * Overlay `top` on `base` field by field (provider level and each mode separately): a value set in
 * `top` wins, anything it leaves unset comes from `base`.
 */
export function overlayModelSettings(base: ModelSettings, top: ModelSettings): ModelSettings {
  const out: Record<string, unknown> = {};
  for (const p of CONFIGURABLE_PROVIDERS) {
    const b = base[p] ?? {};
    const t = top[p] ?? {};
    const merged: { model?: string; effort?: string; modes?: Record<string, ModelChoice> } = {};
    const model = t.model ?? b.model;
    const effort = t.effort ?? b.effort;
    if (model) merged.model = model;
    if (effort) merged.effort = effort;
    for (const mode of EXECUTION_MODES) {
      const bm: ModelChoice = b.modes?.[mode] ?? {};
      const tm: ModelChoice = t.modes?.[mode] ?? {};
      const m = tm.model ?? bm.model;
      const e = tm.effort ?? bm.effort;
      if (m || e) (merged.modes ??= {})[mode] = { ...(m ? { model: m } : {}), ...(e ? { effort: e } : {}) };
    }
    if (Object.keys(merged).length) out[p] = merged;
  }
  return out as ModelSettings;
}

/** The model settings view: what was saved in the factory, what the environment sets, and the result. */
export interface ModelSettingsView {
  /** Saved from the dashboard or API; wins over the environment. */
  saved: ModelSettings;
  /** From FACTORY_<CLAUDE|CODEX>[_<MODE>]_<MODEL|EFFORT> at startup. */
  environment: ModelSettings;
  /** What executions use (unset values fall back to the provider CLI's default). */
  effective: ModelSettings;
  effortLevels: typeof EFFORT_LEVELS;
  modes: readonly string[];
  updatedAt: string | null;
  updatedBy: string | null;
}
