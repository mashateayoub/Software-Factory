import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MockScript } from '@factory/mock-provider';
import { BROKEN, BUDGET, FIXED, createDataset } from './evaluation.js';
import { approve, implReport } from './harness.js';

/** Six held-out cases of one task, and one `dev` case: enough that a clear difference is not chance. */
export function dataset(): string {
  const root = createDataset();
  const cases = join(root, 'tiny', 'v1', 'cases');
  const source = join(cases, 'fix-double');
  const definition = JSON.parse(readFileSync(join(source, 'case.json'), 'utf8'));
  for (const id of ['dev-1', 'held-1', 'held-2', 'held-3', 'held-4', 'held-5', 'held-6']) {
    cpSync(source, join(cases, id), { recursive: true });
    const split = id.startsWith('dev') ? 'dev' : 'held-out';
    writeFileSync(join(cases, id, 'case.json'), JSON.stringify({ ...definition, id, title: id, split }));
  }
  rmSync(source, { recursive: true });
  rmSync(join(cases, 'review-double'), { recursive: true });
  return root;
}

/** Solves the task only when its instructions say what `knows` asks for. */
export const agent =
  (knows: (everything: string) => boolean): MockScript =>
  (req) =>
    req.mode === 'review'
      ? { structuredOutput: approve(req.acceptanceCriteria) }
      : {
          edits: [
            {
              path: 'src/double.js',
              content: knows(JSON.stringify(req)) ? FIXED : `// not yet\n${BROKEN}`,
            },
          ],
          structuredOutput: implReport(),
        };

export const start = (over: Record<string, unknown> = {}) => ({
  split: 'held-out',
  dataset: 'tiny',
  version: 'v1',
  implementer: 'codex',
  reviewer: 'claude-code',
  budget: BUDGET,
  ...over,
});
