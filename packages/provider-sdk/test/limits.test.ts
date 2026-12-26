import { describe, expect, it } from 'vitest';
import { classifyCliFailure, limitResetsAt } from '@factory/provider-sdk';

const now = Date.UTC(2026, 11, 26, 10, 0);
const at = (text: string) => limitResetsAt(text, { now, utc: true });

describe('when a usage limit ends', () => {
  it.each([
    ["You've hit your usage limit. … or try again at 2:24 PM.", '2026-12-26T14:24:00.000Z'],
    ['try again at 12:05 AM', '2026-12-26T00:05:00.000Z'],
    ['or try again at Dec 28th, 2026 9:05 AM.', '2026-12-28T09:05:00.000Z'],
    ['Try again in 3 days 4 hours 5 minutes.', '2026-12-29T14:05:00.000Z'],
    ['Please try again in 1.5s', '2026-12-26T10:00:01.500Z'],
    ['Claude AI usage limit reached|1798300800', new Date(1798300800_000).toISOString()],
  ])('%s', (text, expected) => expect(at(text)).toBe(expected));

  it('is unknown when the provider does not say', () => {
    expect(at("You've hit your usage limit. Try again later.")).toBeUndefined();
    expect(at('try again at Foo 28th, 2026 9:05 AM')).toBeUndefined();
  });

  it('a clock time is in the time zone of the CLI', () => {
    const local = new Date(now);
    local.setHours(14, 24, 0, 0);
    expect(limitResetsAt('try again at 2:24 PM', { now })).toBe(local.toISOString());
  });

  it('knows the words the CLIs use for a limit', () => {
    for (const text of [
      "You've hit your limit · resets 3pm",
      "You've hit your monthly spend limit",
      "You've reached your weekly limit",
      "You've hit your usage limit.",
    ])
      expect(classifyCliFailure(text)).toBe('PROVIDER_RATE_LIMITED');
    expect(classifyCliFailure('the recursion limit was reached')).toBe('PROVIDER_PROCESS_FAILED');
  });
});
