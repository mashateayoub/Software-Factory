import { describe, expect, it } from 'vitest';
import { layoutGraph, railPath } from '../src/graph';
import type { Task, TaskState } from '../src/model';

const task = (id: string, key: string, dependsOn: string[] = [], state: TaskState = 'READY') =>
  ({ id, key, dependsOn, state, title: key }) as Task;

describe('layoutGraph', () => {
  it('places each task one column right of its deepest prerequisite', () => {
    const g = layoutGraph([
      task('ui', 'TASK-4', ['api']),
      task('api', 'TASK-3', ['db', 'auth']),
      task('db', 'TASK-1', [], 'COMPLETED'),
      task('auth', 'TASK-2', ['db']),
      task('docs', 'TASK-10'),
    ]);
    const at = Object.fromEntries(g.nodes.map((n) => [n.task.id, [n.layer, n.row]]));
    expect(at).toEqual({ db: [0, 0], docs: [0, 1], auth: [1, 0], api: [2, 0], ui: [3, 0] });
    expect(
      g.edges.map((e) => `${e.from.task.id}>${e.to.task.id}:${e.clear ? 'clear' : 'danger'}`).sort(),
    ).toEqual(['api>ui:danger', 'auth>api:danger', 'db>api:clear', 'db>auth:clear']);
    for (const e of g.edges) expect(e.to.x).toBeGreaterThan(e.from.x); // rails always run left to right
    expect(railPath(g.edges[0]!)).toMatch(/^M [\d.]+ [\d.]+ C /);
  });

  it('ignores dependencies outside the given tasks and survives an empty project', () => {
    expect(layoutGraph([task('a', 'TASK-1', ['missing'])]).edges).toEqual([]);
    expect(layoutGraph([]).nodes).toEqual([]);
  });
});
