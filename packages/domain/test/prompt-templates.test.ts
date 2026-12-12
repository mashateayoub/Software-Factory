import { describe, expect, it } from 'vitest';
import type { PromptVersion } from '@factory/contracts';
import { PROMPT_TEMPLATES, assertTemplate, promptChecksum, renderPrompt, seedAction } from '@factory/domain';

const version = (
  content: string,
  variables: string[] = [],
  over: Partial<PromptVersion> = {},
): PromptVersion => ({
  template: 't',
  version: 1,
  description: '',
  variables,
  content,
  checksum: promptChecksum(content),
  author: 'repository',
  status: 'active',
  createdAt: '',
  ...over,
});

describe('prompt templates', () => {
  it('every shipped template is valid and named once', () => {
    for (const t of PROMPT_TEMPLATES) expect(() => assertTemplate(t)).not.toThrow();
    expect(new Set(PROMPT_TEMPLATES.map((t) => t.id)).size).toBe(PROMPT_TEMPLATES.length);
  });

  it('inserts values as they are: braces and $ in a value are never expanded', () => {
    expect(renderPrompt(version('{{a}} and {{b}}', ['a', 'b']), { a: '{{b}} $& $1', b: 'x' })).toBe(
      '{{b}} $& $1 and x',
    );
  });

  it('fails on a missing, unknown, undeclared or unused variable, and on changed content', () => {
    expect(() => renderPrompt(version('{{a}}', ['a']), {})).toThrow(/prompt t v1: a/);
    expect(() => renderPrompt(version('x'), { a: '1' })).toThrow(/a/);
    expect(() => renderPrompt(version('{{a}}'), {})).toThrow(/undeclared variable a/);
    expect(() => renderPrompt(version('x', ['a']), { a: '1' })).toThrow(/declared but unused a/);
    expect(() => renderPrompt(version('x', [], { checksum: 'tampered' }))).toThrow(/checksum/);
  });
});

describe('seedAction: shipped text against stored versions', () => {
  const sum = promptChecksum;
  it('a fresh install activates it; the same text again changes nothing', () => {
    expect(seedAction(sum('a'), [])).toEqual({ kind: 'insert', version: 1, status: 'active' });
    expect(seedAction(sum('a'), [version('a')])).toEqual({ kind: 'none' });
  });
  it('new shipped text becomes active; going back to older code activates its version again', () => {
    expect(seedAction(sum('b'), [version('a')])).toEqual({ kind: 'insert', version: 2, status: 'active' });
    const stored = [version('a', [], { status: 'retired' }), version('b', [], { version: 2 })];
    expect(seedAction(sum('a'), stored)).toEqual({ kind: 'activate', version: 1 });
  });
  it('never replaces a version a person activated: new shipped text waits as a candidate', () => {
    const stored = [
      version('a', [], { status: 'retired' }),
      version('mine', [], { version: 2, author: 'lead' }),
    ];
    expect(seedAction(sum('b'), stored)).toEqual({ kind: 'insert', version: 3, status: 'candidate' });
    expect(seedAction(sum('a'), stored)).toEqual({ kind: 'none' });
  });
});
