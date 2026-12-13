import { posix } from 'node:path';
import { readBlobs, readTree, type Tree } from './git-tree.js';
import { isModule, parseModule, type ImportRef, type ModuleInfo } from './modules.js';

export * from './git-tree.js';
export * from './modules.js';
export * from './tests.js';
export * from './architecture.js';

/** Generated or vendored bundles: too large to be worth reading. */
const MAX_MODULE_BYTES = 1_000_000;

export interface ResolvedImport extends ImportRef {
  /** Repository path, or null for a package from outside (or a file that does not exist). */
  path: string | null;
  /** What a rule matches against: the repository path, or `npm:<package>`. */
  target: string;
}
export interface IndexedModule extends Omit<ModuleInfo, 'imports'> {
  path: string;
  imports: ResolvedImport[];
}
export interface CodeIndex {
  sha: string;
  tree: Tree;
  modules: ReadonlyMap<string, IndexedModule>;
  /** Files that import a given file. */
  importers: ReadonlyMap<string, readonly string[]>;
}

// Parsed files by content: an unchanged file is never parsed twice, whatever the commit.
const parsed = new Map<string, ModuleInfo>();
const MAX_PARSED = 20_000;

const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'];
function resolveFile(base: string, tree: Tree): string | null {
  const clean = posix.normalize(base);
  const stem = clean.replace(/\.[cm]?jsx?$/, '');
  for (const c of [
    clean,
    ...EXTENSIONS.map((e) => clean + e),
    ...(stem !== clean ? EXTENSIONS.map((e) => stem + e) : []), // './x.js' written for './x.ts'
    ...EXTENSIONS.map((e) => `${clean}/index${e}`),
  ])
    if (tree.has(c)) return c;
  return null;
}

const json = (text: string): Record<string, unknown> | null => {
  try {
    // tsconfig files may contain comments and trailing commas.
    const bare = text.replace(/("(?:\\.|[^"\\])*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (_, s: string) => s ?? '');
    return JSON.parse(bare.replace(/,(\s*[}\]])/g, '$1')) as Record<string, unknown>;
  } catch {
    return null;
  }
};

const CONDITIONS = new Set(['import', 'module-sync', 'node', 'module', 'require', 'default']);
/** The files an `exports` value can stand for at run time, in the order Node.js would take them. */
function targets(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(targets);
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => (CONDITIONS.has(k) ? targets(v) : []));
}
/** What a package offers under a name: `.` or `./part`, also through a pattern such as `./*`. */
function exported(manifest: Record<string, unknown>, subpath: string): string[] {
  const e = manifest.exports;
  if (e === undefined || e === null)
    return subpath === '.' ? targets(manifest.main ?? './index.js') : [subpath];
  // Without names of parts, the whole value is about the package itself.
  const parts =
    typeof e === 'object' && !Array.isArray(e) && Object.keys(e).some((k) => k.startsWith('.'))
      ? (e as Record<string, unknown>)
      : { '.': e };
  if (subpath in parts) return targets(parts[subpath]);
  const patterns = Object.keys(parts).filter((k) => k.includes('*'));
  for (const k of patterns.sort((a, b) => b.indexOf('*') - a.indexOf('*'))) {
    const [start, end] = k.split('*') as [string, string];
    if (subpath.length >= k.length && subpath.startsWith(start) && subpath.endsWith(end)) {
      const part = subpath.slice(start.length, subpath.length - end.length);
      return targets(parts[k]).map((t) => t.replaceAll('*', part));
    }
  }
  return [];
}

interface Resolver {
  (from: string, specifier: string): { path: string | null; target: string };
}

/** Relative paths, workspace packages by name, and `paths` from tsconfig files. */
function resolver(tree: Tree, contents: ReadonlyMap<string, string>): Resolver {
  const packages = new Map<string, { dir: string; manifest: Record<string, unknown> }>();
  const aliases: Array<{ dir: string; prefix: string; star: boolean; targets: string[] }> = [];
  for (const [path, f] of tree) {
    const dir = posix.dirname(path);
    if (posix.basename(path) === 'package.json') {
      const p = json(contents.get(f.oid) ?? '');
      if (typeof p?.name !== 'string') continue;
      packages.set(p.name, { dir, manifest: p });
    } else if (/^tsconfig[\w.-]*\.json$/.test(posix.basename(path))) {
      const o = (json(contents.get(f.oid) ?? '')?.compilerOptions ?? {}) as {
        baseUrl?: string;
        paths?: Record<string, string[]>;
      };
      for (const [k, targets] of Object.entries(o.paths ?? {}))
        aliases.push({
          dir,
          prefix: k.replace(/\*$/, ''),
          star: k.endsWith('*'),
          targets: targets.map((t) => posix.join(dir, o.baseUrl ?? '.', t)),
        });
    }
  }
  aliases.sort((a, b) => b.dir.length - a.dir.length || b.prefix.length - a.prefix.length);
  return (from, specifier) => {
    const found = (path: string | null) => (path ? { path, target: path } : null);
    if (specifier.startsWith('.')) {
      const base = posix.join(posix.dirname(from), specifier);
      return found(resolveFile(base, tree)) ?? { path: null, target: posix.normalize(base) };
    }
    for (const a of aliases) {
      if (a.dir !== '.' && !from.startsWith(`${a.dir}/`)) continue;
      if (a.star ? !specifier.startsWith(a.prefix) : specifier !== a.prefix) continue;
      for (const t of a.targets) {
        const hit = found(resolveFile(t.replace('*', specifier.slice(a.prefix.length)), tree));
        if (hit) return hit;
      }
    }
    const name = specifier.startsWith('@')
      ? specifier.split('/').slice(0, 2).join('/')
      : specifier.split('/')[0]!;
    const local = packages.get(name);
    if (local) {
      const rest = specifier.slice(name.length + 1);
      for (const file of exported(local.manifest, rest ? `./${rest}` : '.')) {
        const at = posix.join(local.dir, file);
        // Built files are not in the repository: the source they are made from is what matters here.
        const path =
          resolveFile(at, tree) ??
          resolveFile(
            posix.join(local.dir, file.replace(/^(?:\.\/)?(?:dist|build|lib|out)\//, 'src/')),
            tree,
          );
        if (path) return { path, target: path };
      }
      return { path: null, target: `${local.dir}/` };
    }
    return { path: null, target: `npm:${name}` };
  };
}

/** Modules, symbols and the import graph of a commit. Languages other than TypeScript and JavaScript are skipped. */
export async function indexCommit(repoPath: string, sha: string): Promise<CodeIndex> {
  const tree = await readTree(repoPath, sha);
  const sources = [...tree.values()].filter((f) => isModule(f.path) && f.size <= MAX_MODULE_BYTES);
  const config = [...tree.values()].filter(
    (f) =>
      /(?:^|\/)(?:package|tsconfig[\w.-]*)\.json$/.test(f.path) &&
      !f.path.split('/').includes('node_modules'),
  );
  // The parse depends on the extension too (JSX), so it is part of the key.
  const key = (f: { oid: string; path: string }) => `${f.oid}${posix.extname(f.path)}`;
  const contents = await readBlobs(
    repoPath,
    [...sources.filter((f) => !parsed.has(key(f))), ...config].map((f) => f.oid),
  );
  const resolve = resolver(tree, contents);
  const modules = new Map<string, IndexedModule>();
  const importers = new Map<string, string[]>();
  for (const f of sources) {
    let info = parsed.get(key(f));
    if (!info) {
      info = parseModule(f.path, contents.get(f.oid)!);
      if (parsed.size >= MAX_PARSED) parsed.delete(parsed.keys().next().value!);
      parsed.set(key(f), info);
    }
    const imports = info.imports.map((i) => ({ ...i, ...resolve(f.path, i.specifier) }));
    modules.set(f.path, { ...info, path: f.path, imports });
    for (const target of new Set(imports.map((i) => i.path)))
      if (target) importers.set(target, [...(importers.get(target) ?? []), f.path]);
  }
  return { sha, tree, modules, importers };
}

const recent = new Map<string, Promise<CodeIndex>>();
const MAX_RECENT = 4;
/** The index of a commit, kept for the few commits in use: the same commit never has another content. */
export function commitIndex(repoPath: string, sha: string): Promise<CodeIndex> {
  const key = `${repoPath}\0${sha}`;
  const known = recent.get(key);
  if (known) {
    recent.delete(key); // move to the end: the least recently used goes first
    recent.set(key, known);
    return known;
  }
  const index = indexCommit(repoPath, sha);
  recent.set(key, index);
  index.catch(() => recent.delete(key));
  if (recent.size > MAX_RECENT) recent.delete(recent.keys().next().value!);
  return index;
}

export interface SymbolUse {
  path: string;
  line: number;
}
/** Modules that use an exported symbol of a file, also through files that only pass it on. */
export function usesOf(index: CodeIndex, path: string, name: string): SymbolUse[] {
  const out = new Map<string, SymbolUse>();
  const seen = new Set<string>();
  const visit = (from: string, symbol: string) => {
    if (seen.has(`${from}\0${symbol}`)) return; // import cycles
    seen.add(`${from}\0${symbol}`);
    for (const importer of index.importers.get(from) ?? []) {
      const m = index.modules.get(importer)!;
      for (const i of m.imports.filter((x) => x.path === from)) {
        if (i.reexport) {
          if (i.names.includes('*')) visit(importer, symbol);
          i.names.forEach((n, at) => n === symbol && visit(importer, i.exportedAs![at]!));
        } else if (i.names.includes(symbol) || (i.names.includes('*') && m.uses.has(symbol)))
          if (!out.has(importer)) out.set(importer, { path: importer, line: i.line });
      }
    }
  };
  visit(path, name);
  return [...out.values()].sort((a, b) => a.path.localeCompare(b.path));
}
