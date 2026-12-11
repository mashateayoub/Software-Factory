import { describe, expect, it } from 'vitest';
import {
  DEFAULT_IMPLEMENTER_PREFERENCE,
  DEFAULT_REVIEWER_PREFERENCE,
  preferenceFromEnv,
} from '../src/container.js';

describe('default provider roles', () => {
  it('has Claude Code implement and Codex review', () => {
    expect(DEFAULT_IMPLEMENTER_PREFERENCE[0]).toBe('claude-code');
    expect(DEFAULT_REVIEWER_PREFERENCE[0]).toBe('codex');
    // The mock provider is never a routing choice.
    expect([...DEFAULT_IMPLEMENTER_PREFERENCE, ...DEFAULT_REVIEWER_PREFERENCE]).not.toContain('mock');
  });

  it('reads an override from the environment', () => {
    expect(preferenceFromEnv('X', ' codex , claude-code ', DEFAULT_IMPLEMENTER_PREFERENCE)).toEqual([
      'codex',
      'claude-code',
    ]);
    expect(preferenceFromEnv('X', undefined, DEFAULT_REVIEWER_PREFERENCE)).toBe(DEFAULT_REVIEWER_PREFERENCE);
    expect(preferenceFromEnv('X', '  ', DEFAULT_REVIEWER_PREFERENCE)).toBe(DEFAULT_REVIEWER_PREFERENCE);
  });

  it('stops on an invalid value instead of ignoring it', () => {
    for (const bad of ['mock', 'codex,mock', 'gpt', 'codex,codex', 'codex,'])
      expect(() =>
        preferenceFromEnv('FACTORY_REVIEWER_PREFERENCE', bad, DEFAULT_REVIEWER_PREFERENCE),
      ).toThrow(/FACTORY_REVIEWER_PREFERENCE must list/);
  });
});
