import { describe, expect, it } from 'vitest';
import { topologicalOrder } from '../src/index.js';

describe('topologicalOrder', () => {
  it('orders dependencies first, ties broken by input order', () => {
    expect(
      topologicalOrder([
        { ref: 'ui', dependsOn: ['api'] },
        { ref: 'docs', dependsOn: [] },
        { ref: 'api', dependsOn: ['db'] },
        { ref: 'db', dependsOn: [] },
      ]),
    ).toEqual(['docs', 'db', 'api', 'ui']);
  });

  it('reports the cycle path', () => {
    try {
      topologicalOrder([
        { ref: 'a', dependsOn: [] },
        { ref: 'b', dependsOn: ['a', 'd'] },
        { ref: 'c', dependsOn: ['b'] },
        { ref: 'd', dependsOn: ['c'] },
        { ref: 'e', dependsOn: ['d'] },
      ]);
      expect.unreachable();
    } catch (e) {
      expect(e).toMatchObject({ code: 'VALIDATION_FAILED', details: { cycle: ['b', 'd', 'c', 'b'] } });
    }
  });

  it('rejects unknown refs, self-dependencies and duplicates', () => {
    expect(() => topologicalOrder([{ ref: 'a', dependsOn: ['zz'] }])).toThrow(/unknown ref zz/);
    expect(() => topologicalOrder([{ ref: 'a', dependsOn: ['a'] }])).toThrow(/itself/);
    expect(() =>
      topologicalOrder([
        { ref: 'a', dependsOn: [] },
        { ref: 'a', dependsOn: [] },
      ]),
    ).toThrow(/duplicate/);
  });
});
