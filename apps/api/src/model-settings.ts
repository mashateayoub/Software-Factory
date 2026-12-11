import {
  CONFIGURABLE_PROVIDERS,
  EFFORT_LEVELS,
  EXECUTION_MODES,
  ModelNameSchema,
  ModelSettingsSchema,
  type ModelChoice,
  type ModelSettings,
} from '@factory/contracts';

const PREFIX = { 'claude-code': 'CLAUDE', codex: 'CODEX' } as const;

/**
 * Model and effort per provider, optionally per mode, from the environment:
 *
 *   FACTORY_CLAUDE_MODEL, FACTORY_CLAUDE_EFFORT                 every Claude Code execution
 *   FACTORY_CLAUDE_REVIEW_MODEL, FACTORY_CLAUDE_REVIEW_EFFORT   only its reviews (also IMPLEMENT,
 *                                                               PLAN, VERIFY, SPECIFY)
 *   FACTORY_CODEX_…                                             the same for Codex
 *
 * Settings saved in the dashboard are overlaid on these. Unset values fall back to the provider
 * CLI's default. An invalid value, or a variable of this shape with a misspelt mode, stops startup:
 * a setting is never silently ignored.
 */
export function modelSettingsFromEnv(env: NodeJS.ProcessEnv): ModelSettings {
  const known = new Set<string>();
  const out: Record<string, unknown> = {};
  for (const provider of CONFIGURABLE_PROVIDERS) {
    const levels: readonly string[] = EFFORT_LEVELS[provider];
    const read = (name: string, what: 'model' | 'effort') => {
      known.add(name);
      const value = env[name]?.trim();
      if (!value) return undefined;
      if (what === 'model' && !ModelNameSchema.safeParse(value).success)
        throw new Error(`${name} is not a valid model name (got "${value}")`);
      if (what === 'effort' && !levels.includes(value))
        throw new Error(`${name} must be one of ${levels.join(', ')} (got "${value}")`);
      return value;
    };
    const pick = (stem: string): ModelChoice => {
      const model = read(`${stem}_MODEL`, 'model');
      const effort = read(`${stem}_EFFORT`, 'effort');
      return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
    };
    const base = `FACTORY_${PREFIX[provider]}`;
    const settings: Record<string, unknown> = { ...pick(base) };
    const modes: Record<string, ModelChoice> = {};
    for (const mode of EXECUTION_MODES) {
      const c = pick(`${base}_${mode.toUpperCase()}`);
      if (Object.keys(c).length) modes[mode] = c;
    }
    if (Object.keys(modes).length) settings.modes = modes;
    if (Object.keys(settings).length) out[provider] = settings;
  }
  const unknown = Object.keys(env).filter(
    (k) => /^FACTORY_(CLAUDE|CODEX)_(\w+_)?(MODEL|EFFORT)$/.test(k) && !known.has(k),
  );
  if (unknown.length)
    throw new Error(
      `unknown model setting ${unknown.join(', ')}: use FACTORY_<CLAUDE|CODEX>[_<${EXECUTION_MODES.map((m) => m.toUpperCase()).join('|')}>]_<MODEL|EFFORT>`,
    );
  return ModelSettingsSchema.parse(out);
}

/** One line per provider for the startup log, e.g. `codex: model gpt-x, effort medium; review: …`. */
export function describeModelSettings(s: ModelSettings): string[] {
  const part = (c: ModelChoice) =>
    [
      c.model ? `model ${c.model}` : 'model provider default',
      c.effort ? `effort ${c.effort}` : 'effort provider default',
    ].join(', ');
  return CONFIGURABLE_PROVIDERS.map((p) => {
    const ps = s[p] ?? {};
    // A mode inherits what it does not override, exactly as `modelChoice` resolves it.
    const modes = EXECUTION_MODES.flatMap((mode) => {
      const c = ps.modes?.[mode];
      return c ? [`; ${mode}: ${part({ model: c.model ?? ps.model, effort: c.effort ?? ps.effort })}`] : [];
    });
    return `${p}: ${part(ps)}${modes.join('')}`;
  });
}
