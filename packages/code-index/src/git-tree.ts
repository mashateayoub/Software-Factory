import { minimalEnv, runProcess } from '@factory/provider-sdk';

/** A regular file of a commit. Symlinks and submodules are never listed: a link could point outside. */
export interface TreeFile {
  path: string;
  oid: string;
  size: number;
  executable: boolean;
}
export type Tree = ReadonlyMap<string, TreeFile>;

async function git(repoPath: string, args: string[], input?: string): Promise<string> {
  const r = await runProcess(['git', '-C', repoPath, ...args], {
    env: minimalEnv(),
    timeoutMs: 120_000,
    encoding: 'latin1',
    maxBufferBytes: 512 * 1024 * 1024,
    ...(input !== undefined ? { input } : {}),
  });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.trim().slice(-300)}`);
  return r.stdout;
}

/** The files of a commit, as committed: the working tree is never read. */
export async function readTree(repoPath: string, sha: string): Promise<Map<string, TreeFile>> {
  const files = new Map<string, TreeFile>();
  const out = await git(repoPath, ['ls-tree', '-r', '-z', '--long', sha]);
  for (const line of Buffer.from(out, 'latin1').toString('utf8').split('\0')) {
    const m = /^100(644|755) blob ([0-9a-f]+)\s+(\d+)\t([\s\S]+)$/.exec(line);
    if (m) files.set(m[4]!, { path: m[4]!, oid: m[2]!, size: Number(m[3]), executable: m[1] === '755' });
  }
  return files;
}

/** Contents by object id, read in one git process. */
export async function readBlobs(repoPath: string, oids: Iterable<string>): Promise<Map<string, string>> {
  const wanted = [...new Set(oids)];
  const out = new Map<string, string>();
  if (!wanted.length) return out;
  const raw = Buffer.from(await git(repoPath, ['cat-file', '--batch'], `${wanted.join('\n')}\n`), 'latin1');
  let at = 0;
  for (const oid of wanted) {
    const eol = raw.indexOf(0x0a, at);
    const header = raw.subarray(at, eol).toString('latin1');
    const size = Number(/ blob (\d+)$/.exec(header)?.[1] ?? NaN);
    if (!header.startsWith(oid) || Number.isNaN(size)) throw new Error(`git object ${oid} could not be read`);
    out.set(oid, raw.subarray(eol + 1, eol + 1 + size).toString('utf8'));
    at = eol + 1 + size + 1;
  }
  return out;
}

/** Paths added, changed or removed between two trees. */
export function changedPaths(base: Tree, head: Tree): string[] {
  return [...new Set([...base.keys(), ...head.keys()])]
    .filter((p) => base.get(p)?.oid !== head.get(p)?.oid)
    .sort();
}
