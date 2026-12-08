import { describe, expect, it } from 'vitest';
import { classifyRisk } from '../src/index.js';

const base = {
  kind: 'feature' as const,
  title: 'Add sum',
  objective: 'Add a sum function',
  description: '',
  allowedPaths: ['src/math.ts'],
};

describe('classifyRisk', () => {
  it('defaults features to medium', () => expect(classifyRisk(base).level).toBe('medium'));
  it('docs are low', () => expect(classifyRisk({ ...base, kind: 'docs' }).level).toBe('low'));
  it('auth paths are high and need cross-provider review', () => {
    const r = classifyRisk({ ...base, allowedPaths: ['src/auth/login.ts'] });
    expect(r.level).toBe('high');
    expect(r.requiresCrossProviderReview).toBe(true);
    expect(r.reasons.join(' ')).toMatch(/auth/);
  });
  it('destructive text is critical', () =>
    expect(classifyRisk({ ...base, objective: 'DROP TABLE users' }).level).toBe('critical'));
  it('records overrides', () => {
    const r = classifyRisk({ ...base, risk: 'low' });
    expect(r.level).toBe('low');
    expect(r.reasons.at(-1)).toMatch(/override/);
  });
});
