import {
  commitIndex,
  isTestFile,
  readBlobs,
  testCases,
  usesOf,
  type CodeIndex,
  type SymbolInfo,
} from '@factory/code-index';
import type { ContextManifest } from '@factory/contracts';
import { matchesAny } from '@factory/policy-engine';
import { redactSecrets } from '@factory/provider-sdk';

export interface SelectedCode {
  path: string;
  kind: 'definition' | 'caller' | 'test' | 'outline';
  /** For a definition. */
  symbol?: SymbolInfo;
  /** For a caller: the names it uses. */
  names?: string[];
  reason: string;
}
interface CodeTask {
  title: string;
  objective: string;
  description: string;
  acceptanceCriteria: readonly string[];
  allowedPaths: readonly string[];
}

const MAX_FILES = 12;
const MAX_CALLERS = 10;
const MAX_TESTS = 8;
const MAX_DEFINITION_LINES = 60;
const stem = (p: string) =>
  p
    .split('/')
    .at(-1)!
    .replace(/(?:[._-](?:test|spec))?\.\w+$/, '')
    .replace(/^test_/, '');

/**
 * The code a task is about: what it names in the files it may change, who uses that, and which tests
 * cover it. Most relevant first. Only committed files are considered, and nothing is executed.
 */
export function selectCode(index: CodeIndex, task: CodeTask): SelectedCode[] {
  const text = [task.title, task.objective, task.description, ...task.acceptanceCriteria].join('\n');
  const words = new Set(text.match(/[A-Za-z_$][\w$]{2,}/g) ?? []);
  const inScope = [...index.tree.keys()].filter(
    (p) => matchesAny(p, task.allowedPaths) && !p.split('/').includes('node_modules'),
  );
  const named = (p: string) => (index.modules.get(p)?.symbols ?? []).filter((s) => words.has(s.name));
  const mentioned = (p: string) => text.includes(p) || words.has(stem(p));
  const score = (p: string) =>
    named(p).length * 3 + (mentioned(p) ? 2 : 0) + Math.min(1, (index.importers.get(p)?.length ?? 0) / 10);
  const files = inScope
    .filter((p) => !isTestFile(p))
    .map((path) => ({ path, score: score(path) }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, MAX_FILES)
    .map((f) => f.path);

  const out: SelectedCode[] = [];
  const callers = new Map<string, Set<string>>();
  const tests = new Map<string, string>();
  const addTest = (path: string, why: string) => {
    if (!tests.has(path)) tests.set(path, why);
  };
  const anyNamed = files.some((p) => named(p).length);
  for (const path of files) {
    const m = index.modules.get(path);
    const symbols = m ? (anyNamed ? named(path) : m.symbols.filter((s) => s.exported)) : [];
    for (const s of symbols.filter(
      // A method is already inside its class.
      (x) =>
        x.kind !== 'method' || !symbols.some((c) => c.kind === 'class' && x.name.startsWith(`${c.name}.`)),
    ))
      out.push({
        path,
        kind: 'definition',
        symbol: s,
        reason: words.has(s.name) ? `defines ${s.name}, which the task names` : `defines ${s.name}, in scope`,
      });
    for (const s of symbols.filter((x) => x.exported))
      for (const use of usesOf(index, path, s.name))
        if (isTestFile(use.path)) addTest(use.path, `tests ${s.name}`);
        else callers.set(use.path, (callers.get(use.path) ?? new Set()).add(s.name));
    // Languages without an index, and tests that start the program instead of importing it.
    for (const p of index.tree.keys())
      if (isTestFile(p) && stem(p) === stem(path)) addTest(p, `named after ${path}`);
  }
  for (const [path, names] of [...callers].slice(0, MAX_CALLERS))
    out.push({ path, kind: 'caller', names: [...names], reason: `uses ${[...names].join(', ')}` });
  for (const [path, why] of [...tests].slice(0, MAX_TESTS)) out.push({ path, kind: 'test', reason: why });
  for (const path of files)
    if (!out.some((o) => o.path === path && o.kind === 'definition'))
      out.push({ path, kind: 'outline', reason: 'in the scope of the task' });
  return out;
}

/** The selected code as text, within a budget. A part that does not fit is left out, never cut. */
export async function codeContext(
  repoPath: string,
  sha: string,
  task: CodeTask,
  budgetChars: number,
): Promise<{ text: string; manifest: ContextManifest }> {
  const index = await commitIndex(repoPath, sha);
  const selected = selectCode(index, task);
  // Read by the object id the commit names, so this is exactly the code of that commit.
  const contents = await readBlobs(
    repoPath,
    selected.map((s) => index.tree.get(s.path)!).flatMap((f) => (f.size < 1_000_000 ? [f.oid] : [])),
  );
  let text = '';
  const manifest: ContextManifest = [];
  for (const s of selected) {
    const source = contents.get(index.tree.get(s.path)!.oid);
    if (source === undefined) continue;
    const lines = source.split('\n');
    let block = '';
    if (s.kind === 'definition') {
      const { line, endLine, name } = s.symbol!;
      const body = lines.slice(line - 1, Math.min(endLine, line - 1 + MAX_DEFINITION_LINES));
      const more = endLine - line + 1 - body.length;
      block = `### ${s.path}:${line} ${name}\n${body.join('\n')}${more > 0 ? `\n… ${more} more lines` : ''}`;
    } else if (s.kind === 'caller') {
      const uses = new RegExp(`\\b(?:${s.names!.map((n) => n.replace(/\$/g, '\\$')).join('|')})\\b`);
      const found = lines.flatMap((l, i) => (uses.test(l) ? [`${i + 1}: ${l.trim().slice(0, 200)}`] : []));
      block = `### ${s.path} (${s.reason})\n${found.slice(0, 8).join('\n')}`;
    } else if (s.kind === 'test') {
      const cases = testCases(s.path, source).map((t) => `- ${t.name}${t.skipped ? ' (skipped)' : ''}`);
      block = `### ${s.path} (${s.reason})\n${cases.slice(0, 20).join('\n') || 'no named test found'}`;
    } else {
      const symbols = index.modules.get(s.path)?.symbols.filter((x) => x.exported) ?? [];
      block = `### ${s.path} (${lines.length} lines)${symbols.length ? `\nexports ${symbols.map((x) => x.name).join(', ')}` : ''}`;
    }
    block = `${redactSecrets(block)}\n\n`;
    if (text.length + block.length > budgetChars) continue;
    text += block;
    manifest.push({
      source: 'code',
      id: `${s.path}@${sha.slice(0, 12)}`,
      title: s.symbol ? `${s.path} ${s.symbol.name}` : s.path,
      kind: s.kind,
      reason: s.reason,
      chars: block.length,
    });
  }
  return { text: text.trim(), manifest };
}
