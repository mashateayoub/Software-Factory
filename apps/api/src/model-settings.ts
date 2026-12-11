import type { ExecutionMode, ProviderId } from '@factory/contracts';
import type { ProviderModelSettings } from '@factory/orchestration';

/** The effort levels each CLI accepts (`claude --help`; Codex's `model_reasoning_effort`). */
export const EFFORT_LEVELS = {
  'claude-code': ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh'],
} as const satisfies Partial<Record<ProviderId, readonly string[]>>;

const PROVIDERS = { CLAUDE: 'claude-code', CODEX: 'codex' } as const;
const MODES: readonly ExecutionMode[] = ['implement', 'review', 'plan', 'verify', 'specify'];
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,99}$/;

/**
 * Model and effort per provider, optionally per mode, from the environment:
 *
 *   FACTORY_CLAUDE_MODEL, FACTORY_CLAUDE_EFFORT                 every Claude Code execution
 *   FACTORY_CLAUDE_REVIEW_MODEL, FACTORY_CLAUDE_REVIEW_EFFORT   only its reviews (also IMPLEMENT,
 *                                                               PLAN, VERIFY, SPECIFY)
 *   FACTORY_CODEX_…                                             the same for Codex
 *
 * Unset values fall back to the provider CLI's default. An invalid value, or a variable of this
 * shape with a misspelt mode, stops startup: a setting is never silently ignored.
 */
export function modelSettingsFromEnv(
  env: NodeJS.ProcessEnv,
): Partial<Record<ProviderId, ProviderModelSettings>> {
  const known = new Set<string>();
  const out: Partial<Record<ProviderId, ProviderModelSettings>> = {};
  const read = (name: string, provider: 'claude-code' | 'codex', what: 'model' | 'effort') => {
    known.add(name);
    const raw = env[name];
    if (raw === undefined || raw.trim() === '') return undefined;
    const value = raw.trim();
    if (what === 'model' && !MODEL.test(value))
      throw new Error(`${name} is not a valid model name (got "${value}")`);
    const levels: readonly string[] = EFFORT_LEVELS[provider];
    if (what === 'effort' && !levels.includes(value))
      throw new Error(`${name} must be one of ${levels.join(', ')} (got "${value}")`);
    return value;
  };
  for (const [prefix, provider] of Object.entries(PROVIDERS)) {
    const settings: ProviderModelSettings = {};
    const model = read(`FACTORY_${prefix}_MODEL`, provider, 'model');
    const effort = read(`FACTORY_${prefix}_EFFORT`, provider, 'effort');
    if (model) settings.model = model;
    if (effort) settings.effort = effort;
    for (const mode of MODES) {
      const M = mode.toUpperCase();
      const m = read(`FACTORY_${prefix}_${M}_MODEL`, provider, 'model');
      const e = read(`FACTORY_${prefix}_${M}_EFFORT`, provider, 'effort');
      if (m || e) (settings.modes ??= {})[mode] = { ...(m ? { model: m } : {}), ...(e ? { effort: e } : {}) };
    }
    if (Object.keys(settings).length) out[provider] = settings;
  }
  const unknown = Object.keys(env).filter(
    (k) => /^FACTORY_(CLAUDE|CODEX)_(\w+_)?(MODEL|EFFORT)$/.test(k) && !known.has(k),
  );
  if (unknown.length)
    throw new Error(
      `unknown model setting ${unknown.join(', ')}: use FACTORY_<CLAUDE|CODEX>[_<${MODES.map((m) => m.toUpperCase()).join('|')}>]_<MODEL|EFFORT>`,
    );
  return out;
}

/** One line per provider for the startup log, e.g. `codex: model gpt-x, effort medium; review: effort high`. */
export function describeModelSettings(s: Partial<Record<ProviderId, ProviderModelSettings>>): string[] {
  const part = (c: { model?: string; effort?: string }) =>
    [
      c.model ? `model ${c.model}` : 'model provider default',
      c.effort ? `effort ${c.effort}` : 'effort provider default',
    ].join(', ');
  return (['claude-code', 'codex'] as const).map((p) => {
    const ps = s[p] ?? {};
    // A mode inherits what it does not override, exactly as `modelChoice` resolves it.
    const modes = Object.entries(ps.modes ?? {}).map(
      ([mode, c]) => `; ${mode}: ${part({ model: c.model ?? ps.model, effort: c.effort ?? ps.effort })}`,
    );
    return `${p}: ${part(ps)}${modes.join('')}`;
  });
}
