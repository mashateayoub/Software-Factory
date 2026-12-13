import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gitIn } from '../../../tests/support/run.js';

/** A repository with one commit per file set (null deletes a file). Returns its path and the commits. */
export async function repository(...commits: Array<Record<string, string | null>>) {
  const repoPath = mkdtempSync(join(tmpdir(), 'index-'));
  const git = gitIn(repoPath);
  await git('init', '-q');
  const shas: string[] = [];
  for (const files of commits) {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repoPath, p)), { recursive: true });
      if (text === null) rmSync(join(repoPath, p));
      else writeFileSync(join(repoPath, p), text);
    }
    await git('add', '-A');
    await git('commit', '-qm', 'c', '--allow-empty');
    shas.push(await git('rev-parse', 'HEAD'));
  }
  return { repoPath, shas, change: { repoPath, base: shas.at(-2)!, head: shas.at(-1)! } };
}
