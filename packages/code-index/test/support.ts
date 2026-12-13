import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A repository with one commit per file set (null deletes a file). Returns its path and the commits. */
export function repository(...commits: Array<Record<string, string | null>>) {
  const repoPath = mkdtempSync(join(tmpdir(), 'index-'));
  const git = (...a: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', repoPath, ...a],
      { encoding: 'utf8' },
    ).trim();
  git('init', '-q');
  const shas = commits.map((files) => {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repoPath, p)), { recursive: true });
      if (text === null) rmSync(join(repoPath, p));
      else writeFileSync(join(repoPath, p), text);
    }
    git('add', '-A');
    git('commit', '-qm', 'c', '--allow-empty');
    return git('rev-parse', 'HEAD');
  });
  return { repoPath, shas, change: { repoPath, base: shas.at(-2)!, head: shas.at(-1)! } };
}
