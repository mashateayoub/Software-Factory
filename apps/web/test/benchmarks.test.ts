import { describe, expect, it } from 'vitest';
import { complete, emptyForm, newVariant, providersOf, rangeText, runRequest } from '../src/benchmarks';

const filled = () => ({
  ...emptyForm(),
  dataset: 'factory-core@v1',
  usd: '5',
  tokens: { codex: '1000', 'claude-code': '2000' },
  executions: '10',
  minutes: '30',
});

describe('the form for a benchmark run', () => {
  it('asks for a token limit for the implementer and the reviewer', () => {
    expect(providersOf([newVariant('codex')])).toEqual(['codex', 'claude-code']);
    expect(providersOf([newVariant('mock')])).toEqual(['mock']);
  });

  it('is not complete without every limit', () => {
    expect(complete(filled())).toBe(true);
    expect(complete({ ...filled(), usd: '' })).toBe(false);
    expect(complete({ ...filled(), tokens: { codex: '1000' } })).toBe(false);
    expect(complete({ ...filled(), dataset: '' })).toBe(false);
  });

  it('names two variants of one implementer apart', () => {
    const variants = [newVariant('codex'), { ...newVariant('codex'), model: ' other ' }];
    expect(runRequest({ ...filled(), variants }).variants).toEqual([
      { name: 'codex', implementer: 'codex' },
      { name: 'codex-2', implementer: 'codex', models: { codex: { model: 'other' } } },
    ]);
  });

  it('says when nothing can be estimated', () => {
    expect(rangeText(null, String)).toBe('cannot be estimated yet');
    expect(rangeText({ low: 1, expected: 2, high: 3 }, String)).toBe('2 (1 to 3)');
  });
});
