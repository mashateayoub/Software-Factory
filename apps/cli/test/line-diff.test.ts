import { describe, expect, it } from 'vitest';
import { lineDiff } from '../src/line-diff.js';

describe('lineDiff', () => {
  it('lists only what changed, in order', () => {
    expect(lineDiff('a\nb\nc', 'a\nB\nc\nd')).toEqual([
      { op: '-', line: 'b' },
      { op: '+', line: 'B' },
      { op: '+', line: 'd' },
    ]);
    expect(lineDiff('same', 'same')).toEqual([]);
  });
});
