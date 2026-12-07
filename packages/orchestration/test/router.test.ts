import { describe, expect, it } from 'vitest';
import type { ProviderHealth, ProviderId } from '@factory/contracts';
import { routeTask } from '../src/index.js';

const h = (provider: ProviderId, status: ProviderHealth['status'] = 'healthy'): ProviderHealth => ({
  provider,
  status,
  installed: true,
  authenticated: true,
  authMethod: 'x',
  version: '1',
  detail: '',
  checkedAt: '',
});
const base = {
  requestedImplementer: null,
  requestedReviewer: null,
  risk: 'medium' as const,
  preference: ['codex', 'claude-code', 'mock'] as ProviderId[],
};

describe('routeTask', () => {
  it('prefers cross-provider review', () => {
    const r = routeTask({ ...base, health: [h('codex'), h('claude-code')] });
    expect(r).toMatchObject({ implementer: 'codex', reviewer: 'claude-code', crossProvider: true });
  });
  it('honours fixed providers and explains decisions', () => {
    const r = routeTask({
      ...base,
      requestedImplementer: 'claude-code',
      health: [h('codex'), h('claude-code')],
    });
    expect(r).toMatchObject({ implementer: 'claude-code', reviewer: 'codex', policy: 'fixed' });
    expect('reasons' in r && r.reasons.join(' ')).toMatch(/fixed by task/);
  });
  it('falls back when the requested provider is unhealthy', () => {
    const r = routeTask({
      ...base,
      requestedImplementer: 'codex',
      health: [h('codex', 'unavailable'), h('claude-code'), h('mock')],
    });
    expect(r).toMatchObject({ implementer: 'claude-code', policy: 'fallback' });
  });
  it('allows same-provider review for medium risk when only one provider is healthy', () => {
    const r = routeTask({ ...base, health: [h('codex'), h('claude-code', 'unavailable')] });
    expect(r).toMatchObject({ implementer: 'codex', reviewer: 'codex', crossProvider: false });
  });
  it('blocks high-risk work without an independent reviewer', () => {
    const r = routeTask({ ...base, risk: 'high', health: [h('codex')] });
    expect(r).toMatchObject({ blocked: true });
  });
  it('blocks when nothing is healthy', () =>
    expect(routeTask({ ...base, health: [h('codex', 'unavailable')] })).toMatchObject({ blocked: true }));
});
