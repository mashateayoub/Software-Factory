import { describe, expect, it } from 'vitest';
import { describeModelSettings, modelSettingsFromEnv } from '../src/model-settings.js';

const env = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv;

describe('model and effort settings from the environment', () => {
  it('is empty when nothing is set: every provider uses its CLI default', () => {
    expect(modelSettingsFromEnv(env({}))).toEqual({});
    expect(describeModelSettings({})).toEqual([
      'claude-code: model provider default, effort provider default',
      'codex: model provider default, effort provider default',
    ]);
  });

  it('reads provider-wide values and per-mode overrides', () => {
    const s = modelSettingsFromEnv(
      env({
        FACTORY_CLAUDE_MODEL: 'claude-opus-5-5',
        FACTORY_CLAUDE_EFFORT: 'medium',
        FACTORY_CLAUDE_REVIEW_EFFORT: 'max',
        FACTORY_CODEX_REVIEW_EFFORT: 'xhigh',
        FACTORY_CODEX_IMPLEMENT_MODEL: 'gpt-fast',
        FACTORY_CODEX_EFFORT: ' ', // blank means unset
      }),
    );
    expect(s).toEqual({
      'claude-code': { model: 'claude-opus-5-5', effort: 'medium', modes: { review: { effort: 'max' } } },
      codex: { modes: { review: { effort: 'xhigh' }, implement: { model: 'gpt-fast' } } },
    });
    expect(describeModelSettings(s)[0]).toBe(
      'claude-code: model claude-opus-5-5, effort medium; review: model claude-opus-5-5, effort max',
    );
    // Codex review 1 of PR #10: a mode that overrides one setting inherits the other, as executions do.
    expect(describeModelSettings(s)[1]).toBe(
      'codex: model provider default, effort provider default; implement: model gpt-fast, effort provider default; review: model provider default, effort xhigh',
    );
  });

  it("validates each provider's own effort levels", () => {
    expect(() => modelSettingsFromEnv(env({ FACTORY_CODEX_EFFORT: 'max' }))).toThrow(
      /FACTORY_CODEX_EFFORT must be one of minimal, low, medium, high, xhigh/,
    );
    expect(() => modelSettingsFromEnv(env({ FACTORY_CLAUDE_EFFORT: 'minimal' }))).toThrow(
      /FACTORY_CLAUDE_EFFORT must be one of low, medium, high, xhigh, max/,
    );
    expect(() => modelSettingsFromEnv(env({ FACTORY_CLAUDE_MODEL: 'opus --dangerously' }))).toThrow(
      /not a valid model name/,
    );
  });

  it('stops on a misspelt setting instead of ignoring it', () => {
    expect(() => modelSettingsFromEnv(env({ FACTORY_CLAUDE_REVEIW_EFFORT: 'high' }))).toThrow(
      /unknown model setting FACTORY_CLAUDE_REVEIW_EFFORT/,
    );
  });
});
