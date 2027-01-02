import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, readFile, readdir, writeFile, chmod } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import {
  DatasetManifestSchema,
  EvaluationCaseSchema,
  FactoryError,
  type DatasetManifest,
  type EvaluationCase,
} from '@factory/contracts';

const MANIFEST = 'manifest.json';

/** The folders of a case, besides `case.json`. Each is laid over the one before it. */
export const CASE_PARTS = {
  /** What the agent starts from. */
  repo: 'repo',
  /** The change a reviewer is given (review cases). */
  change: 'change',
  /** The reference solution. Never shown to an agent. */
  solution: 'solution',
  /** A second, differently built solution: the hidden checks must accept it too. Never shown. */
  alternative: 'alternative',
  /** The hidden checks. Never shown. */
  hidden: 'hidden',
} as const;
export type CasePart = keyof typeof CASE_PARTS;
export const SECRET_PARTS: readonly CasePart[] = ['solution', 'alternative', 'hidden'];

export interface LoadedCase {
  definition: EvaluationCase;
  /** Absolute path of the case's folder. */
  dir: string;
  parts: ReadonlySet<CasePart>;
}
export interface Dataset {
  name: string;
  version: string;
  dir: string;
  /** Null until the version is published. */
  manifest: DatasetManifest | null;
  cases: LoadedCase[];
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );
const invalid = (message: string, details: Record<string, unknown> = {}) =>
  new FactoryError('VALIDATION_FAILED', message, details);

/** Every regular file below a folder, as sorted `/` paths. A link could lead anywhere, so it is refused. */
export async function listFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.isDirectory()) await walk(path);
      else if (e.isFile()) out.push(relative(root, path).split(sep).join('/'));
      else throw invalid(`${relative(root, path)} is not a regular file`);
    }
  };
  await walk(root);
  return out.sort();
}

export async function computeManifest(dir: string, name: string, version: string): Promise<DatasetManifest> {
  const files: Record<string, string> = {};
  for (const f of await listFiles(dir)) if (f !== MANIFEST) files[f] = sha256(await readFile(join(dir, f)));
  return { name, version, files, checksum: checksumOf(name, version, files) };
}
const checksumOf = (name: string, version: string, files: Record<string, string>) =>
  sha256(
    [
      `${name}@${version}`,
      ...Object.keys(files)
        .sort()
        .map((f) => `${files[f]}  ${f}`),
    ].join('\n'),
  );

/** What differs between a manifest and the files on disk; empty when nothing does. */
export async function manifestProblems(dir: string, manifest: DatasetManifest): Promise<string[]> {
  const now = await computeManifest(dir, manifest.name, manifest.version);
  const problems: string[] = [];
  for (const f of new Set([...Object.keys(manifest.files), ...Object.keys(now.files)])) {
    if (!now.files[f]) problems.push(`${f} is missing`);
    else if (!manifest.files[f]) problems.push(`${f} was added after this version was published`);
    else if (manifest.files[f] !== now.files[f])
      problems.push(`${f} was changed after this version was published`);
  }
  if (checksumOf(manifest.name, manifest.version, manifest.files) !== manifest.checksum)
    problems.push('the manifest itself was changed');
  return problems;
}

export async function loadCase(dir: string): Promise<LoadedCase> {
  const file = join(dir, 'case.json');
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    throw invalid(`${file}: ${(e as Error).message}`);
  }
  const parsed = EvaluationCaseSchema.safeParse(raw);
  if (!parsed.success)
    throw invalid(
      `${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  const parts = new Set<CasePart>();
  for (const [part, folder] of Object.entries(CASE_PARTS))
    if (await exists(join(dir, folder))) parts.add(part as CasePart);
  return { definition: parsed.data, dir, parts };
}

/** `verify` (the default) refuses a published version whose files are not the published ones. */
export async function loadDataset(
  root: string,
  name: string,
  version: string,
  opts: { verify?: boolean } = {},
): Promise<Dataset> {
  const { shape } = DatasetManifestSchema;
  if (!shape.name.safeParse(name).success || !shape.version.safeParse(version).success)
    throw invalid(`not a dataset name and version: ${name}@${version}`);
  const dir = join(root, name, version);
  if (!(await exists(dir))) throw new FactoryError('NOT_FOUND', `dataset ${name}@${version}`);
  let manifest: DatasetManifest | null = null;
  if (await exists(join(dir, MANIFEST))) {
    const text = await readFile(join(dir, MANIFEST), 'utf8');
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      // Left undefined: the schema refuses it below.
    }
    const parsed = DatasetManifestSchema.safeParse(raw);
    if (!parsed.success) throw invalid(`dataset ${name}@${version}: the manifest is not valid`);
    manifest = parsed.data;
    if (manifest.name !== name || manifest.version !== version)
      throw invalid(`dataset ${name}@${version}: the manifest names ${manifest.name}@${manifest.version}`);
    const problems = opts.verify === false ? [] : await manifestProblems(dir, manifest);
    if (problems.length)
      throw invalid(`dataset ${name}@${version} is not what was published: ${problems.join('; ')}`, {
        problems,
      });
  }
  const cases: LoadedCase[] = [];
  for (const id of (await readdir(join(dir, 'cases')).catch(() => [])).sort()) {
    const c = await loadCase(join(dir, 'cases', id));
    if (c.definition.id !== id) throw invalid(`the case in ${id}/ calls itself ${c.definition.id}`);
    cases.push(c);
  }
  return { name, version, dir, manifest, cases };
}

export async function listDatasets(root: string): Promise<Array<{ name: string; version: string }>> {
  const dirs = async (path: string) =>
    (await readdir(path, { withFileTypes: true }).catch(() => []))
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  const out = [];
  for (const name of (await dirs(root)).sort())
    for (const version of (await dirs(join(root, name))).sort(
      (a, b) => Number(a.slice(1)) - Number(b.slice(1)),
    ))
      out.push({ name, version });
  return out;
}

/** Fix a version by writing its manifest. A published version is never published again: make a new one. */
export async function publishDataset(root: string, name: string, version: string): Promise<DatasetManifest> {
  const { dir, manifest } = await loadDataset(root, name, version, { verify: false });
  if (manifest)
    throw invalid(`${name}@${version} is already published; copy it to a new version to change it`);
  const m = await computeManifest(dir, name, version);
  await writeFile(join(dir, MANIFEST), JSON.stringify(m, null, 2) + '\n', { flag: 'wx' });
  return m;
}

/** Lay the named parts of a case over each other in `target` (created if needed). */
export async function assemble(c: LoadedCase, parts: readonly CasePart[], target: string): Promise<void> {
  await mkdir(target, { recursive: true });
  for (const part of parts)
    if (c.parts.has(part)) {
      await cp(join(c.dir, CASE_PARTS[part]), target, { recursive: true, force: true });
      // The dataset may be read-only; the copy is worked in and removed.
      await makeWritable(target);
    }
}

async function makeWritable(path: string): Promise<void> {
  const stat = await lstat(path);
  if (stat.isSymbolicLink()) return;
  await chmod(path, stat.mode | 0o200);
  if (stat.isDirectory()) for (const name of await readdir(path)) await makeWritable(join(path, name));
}
