import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { readBlobs, readTree } from '@factory/code-index';
import {
  FactoryError,
  SkillManifestSchema,
  type ImportedSkill,
  type SkillManifest,
  type SkillOrigin,
} from '@factory/contracts';
import { redactSecrets } from '@factory/provider-sdk';

/** Where a project keeps skills of its own. Agents can never write there: it is a protected path. */
export const PROJECT_SKILLS = '.factory/skills/';
/** A skill has to leave room for the rest of the context. */
const MAX_TEXT = 6_000;

export interface Skill {
  manifest: SkillManifest;
  origin: SkillOrigin;
  /** SHA-256 over every file of the skill. */
  checksum: string;
  /** What an agent reads. The same for every provider. */
  text: string;
  scripts: ImportedSkill['scripts'];
}
export interface InvalidSkill {
  id: string;
  origin: SkillOrigin;
  reason: string;
}

const TOOLS: Record<SkillManifest['tools'][number], string> = {
  'read-files': 'reading files',
  'edit-files': 'editing files in scope',
  'run-commands': 'running the project’s commands',
};

/**
 * The one adapter from a skill to what an agent reads. Providers differ in how they are started, not in
 * what they are told, so there is no copy of a skill per provider.
 */
export function renderSkill(
  m: SkillManifest,
  instructions: string,
  files: ReadonlyArray<{ file: string; content: string }> = [],
): string {
  return [
    m.description,
    `Needs: ${m.inputs}`,
    `Result: ${m.outputs}`,
    `Uses: ${m.tools.map((t) => TOOLS[t]).join(', ')}`,
    instructions.trim(),
    `Done when:\n${m.validation.map((v) => `- ${v}`).join('\n')}`,
    ...(m.scripts.length
      ? [`The factory checks the result itself with: ${m.scripts.map((s) => s.name).join(', ')}.`]
      : []),
    ...files.map((f) => `#### ${f.file}\n${f.content.trim()}`),
  ].join('\n\n');
}

/** Read one skill from its files. Throws with the reason when anything in it is not valid. */
export function parseSkill(folder: string, files: ReadonlyMap<string, string>, origin: SkillOrigin): Skill {
  const bad = (reason: string) => new FactoryError('VALIDATION_FAILED', `skill ${folder}: ${reason}`);
  const main = files.get('SKILL.md');
  if (main === undefined) throw bad('there is no SKILL.md');
  const [, header, instructions] = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(main) ?? [];
  if (header === undefined) throw bad('SKILL.md must start with a header between two lines of ---');
  let raw: unknown;
  try {
    raw = parse(header);
  } catch (e) {
    throw bad(`the header is not valid YAML: ${(e as Error).message.split('\n')[0]}`);
  }
  const parsed = SkillManifestSchema.safeParse(raw);
  if (!parsed.success)
    throw bad(
      parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.') || 'header'}: ${i.message}`)
        .join('; '),
    );
  const m = parsed.data;
  if (m.id !== folder) throw bad(`its id is ${m.id}, but its folder is ${folder}`);
  if (!instructions!.trim()) throw bad('there are no instructions below the header');
  const named = [...m.files, ...m.scripts.map((s) => s.file)];
  const missing = named.filter((f) => !files.has(f));
  if (missing.length) throw bad(`missing file ${missing.join(', ')}`);
  const unnamed = [...files.keys()].filter((f) => f !== 'SKILL.md' && !named.includes(f));
  if (unnamed.length) throw bad(`the header does not name ${unnamed.join(', ')}`);
  for (const [f, text] of files)
    if (redactSecrets(text) !== text) throw bad(`${f} seems to contain a credential`);
  const pick = (names: readonly string[]) => names.map((file) => ({ file, content: files.get(file)! }));
  const text = renderSkill(m, instructions!, pick(m.files));
  if (text.length > MAX_TEXT)
    throw bad(`it is ${text.length} characters long; an agent gets at most ${MAX_TEXT}. Split it`);
  const hash = createHash('sha256');
  for (const f of [...files.keys()].sort()) hash.update(`${f}\0${files.get(f)!.length}\0${files.get(f)!}`);
  return {
    manifest: m,
    origin,
    checksum: hash.digest('hex'),
    text,
    scripts: pick(m.scripts.map((s) => s.file)),
  };
}

function collect(folders: ReadonlyMap<string, ReadonlyMap<string, string>>, origin: SkillOrigin) {
  const skills: Skill[] = [];
  const invalid: InvalidSkill[] = [];
  for (const [id, files] of [...folders].sort(([a], [b]) => a.localeCompare(b)))
    try {
      skills.push(parseSkill(id, files, origin));
    } catch (e) {
      invalid.push({ id, origin, reason: (e as Error).message });
    }
  return { skills, invalid };
}

/** The starter skills that come with the factory. */
export async function factorySkills(dir: string) {
  const folders = new Map<string, Map<string, string>>();
  for (const d of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    const files = new Map<string, string>();
    for (const f of await readdir(join(dir, d.name), { recursive: true, withFileTypes: true }))
      if (f.isFile()) {
        const path = join(f.parentPath ?? f.path, f.name);
        files.set(path.slice(join(dir, d.name).length + 1), await readFile(path, 'utf8'));
      }
    folders.set(d.name, files);
  }
  return collect(folders, 'factory');
}

/** A project's own skills, as committed on its default branch. */
export async function projectSkills(repoPath: string, ref: string) {
  const tree = await readTree(repoPath, ref);
  const files = [...tree.values()].filter((f) => f.path.startsWith(PROJECT_SKILLS) && f.size < 200_000);
  const contents = await readBlobs(
    repoPath,
    files.map((f) => f.oid),
  );
  const folders = new Map<string, Map<string, string>>();
  for (const f of files) {
    const [id, ...rest] = f.path.slice(PROJECT_SKILLS.length).split('/');
    if (!rest.length) continue; // a file next to the skill folders
    folders.set(id!, (folders.get(id!) ?? new Map()).set(rest.join('/'), contents.get(f.oid)!));
  }
  return collect(folders, 'project');
}
