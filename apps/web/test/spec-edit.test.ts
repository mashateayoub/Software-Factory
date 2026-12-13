import { describe, expect, it } from 'vitest';
import { listText, parseList } from '../src/spec-edit';

describe('lists edited as text', () => {
  it('an untouched text gives back the same list, also with line breaks or commas inside an item', () => {
    const items = ['one\ntwo', 'three'];
    expect(parseList(listText(items), items)).toBe(items);
    const inline = ['src/{a,b}.ts'];
    expect(parseList(listText(inline, true), inline, true)).toBe(inline);
  });
  it('splits, trims and drops empty items once changed', () => {
    expect(parseList('a\n\n  b  \n', ['a'])).toEqual(['a', 'b']);
    expect(parseList('FR-1,FR-2, ', ['FR-1'], true)).toEqual(['FR-1', 'FR-2']);
    expect(parseList('', ['a'], true)).toEqual([]);
  });
});
