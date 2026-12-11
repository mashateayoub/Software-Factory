import { describe, expect, it } from 'vitest';
import type { ProviderHealth, ProviderId } from '@factory/contracts';
import { modelChoice, reviewerOrder, routeTask } from '../src/index.js';
import { overlayModelSettings, type ModelSettings } from '@factory/contracts';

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

describe('routeTask with a separate reviewer order', () => {
  const roles = {
    ...base,
    preference: ['claude-code', 'codex'] as ProviderId[],
    reviewerPreference: ['codex', 'claude-code'] as ProviderId[],
  };
  const both = [h('codex'), h('claude-code')];
  it('implements with the first implementer and reviews with the first reviewer', () => {
    const r = routeTask({ ...roles, health: both });
    expect(r).toMatchObject({ implementer: 'claude-code', reviewer: 'codex', crossProvider: true });
    expect('reasons' in r && r.reasons.join(' ')).toMatch(/reviewer by preference order.*codex/);
  });
  it('never reviews on the implementer when the reviewer order starts with it', () => {
    const r = routeTask({ ...roles, requestedImplementer: 'codex', health: both });
    expect(r).toMatchObject({ implementer: 'codex', reviewer: 'claude-code', crossProvider: true });
  });
  it('falls back to the implementer order when no reviewer order is given', () => {
    const { reviewerPreference: _omit, ...implOnly } = roles;
    void _omit;
    expect(routeTask({ ...implOnly, health: both })).toMatchObject({
      implementer: 'claude-code',
      reviewer: 'codex',
    });
  });
  it('Codex review 1 of PR #7: a provider left out of a partial reviewer list still reviews before self-review', () => {
    const only = (reviewerPreference: ProviderId[], extra = {}) =>
      routeTask({ ...roles, reviewerPreference, health: both, ...extra });
    // The reviewer list names only the implementer: the other healthy provider reviews.
    expect(only(['claude-code'])).toMatchObject({
      implementer: 'claude-code',
      reviewer: 'codex',
      crossProvider: true,
    });
    expect(only(['claude-code'], { risk: 'high' })).toMatchObject({
      implementer: 'claude-code',
      reviewer: 'codex',
    });
    expect(only(['codex'], { requestedImplementer: 'codex' })).toMatchObject({
      implementer: 'codex',
      reviewer: 'claude-code',
      crossProvider: true,
    });
    expect(only(['codex'], { requestedImplementer: 'codex', risk: 'critical' })).toMatchObject({
      reviewer: 'claude-code',
    });
  });
  it('orders review candidates: reviewer list first, then the rest of the implementer list, once each', () => {
    expect(reviewerOrder(['claude-code', 'codex'], ['codex'])).toEqual(['codex', 'claude-code']);
    expect(reviewerOrder(['claude-code', 'codex'])).toEqual(['claude-code', 'codex']);
    expect(reviewerOrder(['codex'], ['codex', 'claude-code'])).toEqual(['codex', 'claude-code']);
  });
  it('keeps high-risk independence: an unhealthy preferred reviewer is replaced, never doubled up', () => {
    const r = routeTask({ ...roles, risk: 'high', health: [h('codex', 'unavailable'), h('claude-code')] });
    expect(r).toMatchObject({ blocked: true });
  });
});

describe('modelChoice', () => {
  const settings: ModelSettings = {
    codex: { model: 'gpt-a', effort: 'medium', modes: { review: { effort: 'xhigh' } } },
    'claude-code': { modes: { implement: { model: 'claude-b' } } },
  };
  it('takes the mode setting, else the provider setting, else nothing; model and effort independently', () => {
    expect(modelChoice(settings, 'codex', 'implement')).toEqual({ model: 'gpt-a', effort: 'medium' });
    expect(modelChoice(settings, 'codex', 'review')).toEqual({ model: 'gpt-a', effort: 'xhigh' });
    expect(modelChoice(settings, 'claude-code', 'implement')).toEqual({ model: 'claude-b' });
    expect(modelChoice(settings, 'claude-code', 'review')).toEqual({});
    expect(modelChoice(settings, 'mock', 'specify')).toEqual({});
  });
  it('overlays saved settings on the environment field by field', () => {
    const environment: ModelSettings = {
      codex: { model: 'gpt-env', effort: 'low', modes: { review: { model: 'gpt-r' } } },
    };
    const saved: ModelSettings = { codex: { effort: 'high', modes: { review: { effort: 'xhigh' } } } };
    expect(overlayModelSettings(environment, saved)).toEqual({
      codex: { model: 'gpt-env', effort: 'high', modes: { review: { model: 'gpt-r', effort: 'xhigh' } } },
    });
    expect(overlayModelSettings(environment, {})).toEqual(environment);
  });
});
