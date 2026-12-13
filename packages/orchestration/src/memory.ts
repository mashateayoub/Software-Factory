import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { readBlobs, readTree } from '@factory/code-index';
import { FactoryError, SkillImportSchema } from '@factory/contracts';
import {
  INSTRUCTION_FILES,
  instructionText,
  sectionFor,
  withManagedSection,
  type GeneratedFile,
} from '@factory/domain';
import { matchesAny, scopeOverlaps } from '@factory/policy-engine';
import { redactSecrets } from '@factory/provider-sdk';
import { git } from '@factory/workspace-manager';
import { isExpired } from './context.js';
import { makeEvent, type EventBus } from './events.js';
import type { FactoryService } from './service.js';
import { factorySkills, projectSkills, type Skill } from './skills.js';
import type { FactoryStore, KnowledgeRecord, ProjectRecord, TaskRecord } from './store.js';

export interface MemoryDeps {
  store: FactoryStore;
  service: FactoryService;
  bus: EventBus;
  /** Folder with the starter skills. */
  skillsDir: string;
}

export interface ReviewItem {
  entry: KnowledgeRecord;
  /** Why a person should look at it. Nothing is changed for them. */
  reasons: string[];
}

/** More than half of the lines in the files an entry describes changed since it was confirmed. */
const CHANGED_A_LOT = 0.5;
const MIN_CHANGED_LINES = 20;
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? []);

/** What a project knows, kept correct over time (ADR 0025). */
export class ProjectMemory {
  constructor(private readonly deps: MemoryDeps) {}

  private async entry(id: string): Promise<KnowledgeRecord> {
    const k = await this.deps.store.getKnowledge(id);
    if (!k) throw new FactoryError('NOT_FOUND', `knowledge ${id} not found`);
    return k;
  }
  private event(
    type: 'knowledge.deleted' | 'knowledge.confirmed' | 'knowledge.created' | 'knowledge.updated',
    projectId: string,
    actor: string,
    payload: Record<string, unknown>,
  ) {
    return makeEvent(type, { projectId, correlationId: randomUUID() }, actor, payload);
  }
  private async publish(e: ReturnType<typeof makeEvent>) {
    await this.deps.store.appendAudit(e);
    this.deps.bus.publish(e);
  }

  async versions(id: string) {
    await this.entry(id);
    return (await this.deps.store.listKnowledgeVersions(id)).reverse();
  }

  /** The exact knowledge a past execution was given. The text of a deleted entry is gone, and says so. */
  async givenTo(executionId: string) {
    const e = await this.deps.store.getExecution(executionId);
    if (!e) throw new FactoryError('NOT_FOUND', `execution ${executionId} not found`);
    const items = (e.contextManifest ?? []).filter((m) => m.source === 'knowledge');
    return Promise.all(
      items.map(async (m) => {
        const found = (await this.deps.store.listKnowledgeVersions(m.id)).find(
          (v) => v.version === m.version,
        );
        return {
          id: m.id,
          title: m.title,
          version: m.version ?? null,
          body: found?.content?.body ?? null,
          note:
            m.version === undefined
              ? 'given before versions were recorded'
              : !found
                ? 'this version is not known'
                : found.content
                  ? null
                  : 'the entry was deleted, with its text',
        };
      }),
    );
  }

  /** A person read the entry and it is still right. */
  async confirm(id: string, actor: string, input: { reviewAt?: string | null } = {}) {
    const k = await this.entry(id);
    const at = await this.deps.service.targetHead(k.projectId);
    const updated = await this.deps.store.updateKnowledge(
      id,
      { confirmedAt: at, reviewAt: input.reviewAt ?? null },
      { author: actor },
    );
    await this.publish(
      this.event('knowledge.confirmed', k.projectId, actor, { knowledgeId: id, title: k.title, commit: at }),
    );
    return updated;
  }

  /** Remove the text for good, in every version. The title stays, so that old manifests can be read. */
  async remove(id: string, actor: string) {
    const k = await this.entry(id);
    const e = this.event('knowledge.deleted', k.projectId, actor, {
      knowledgeId: id,
      title: k.title,
      versions: k.version,
    });
    const deleted = await this.deps.store.deleteKnowledge(id, e);
    this.deps.bus.publish(e);
    return deleted;
  }

  /** Entries in use that may no longer be right, with the reason. Nothing is archived or changed. */
  async review(projectId: string, now = Date.now()): Promise<ReviewItem[]> {
    const project = await this.deps.service.getProject(projectId);
    const entries = await this.deps.store.listKnowledge({ projectId, status: 'active' });
    const head = await this.deps.service.targetHead(projectId);
    const paths = head ? [...(await readTree(project.repositoryPath, head)).keys()] : null;
    const out: ReviewItem[] = [];
    for (const k of entries) {
      const reasons: string[] = [];
      if (isExpired(k, now)) reasons.push('it has expired, so agents no longer get it');
      if (k.reviewAt && Date.parse(k.reviewAt) <= now) reasons.push('its review date has come');
      if (paths && head && k.appliesTo.length) {
        const gone = k.appliesTo.filter((g) => !paths.some((p) => matchesAny(p, [g])));
        if (gone.length) reasons.push(`no file matches ${gone.join(', ')} any more`);
        const changed = gone.length < k.appliesTo.length && (await this.changeSince(project, k, head, paths));
        if (changed) reasons.push(changed);
      }
      const newer = entries.find(
        (d) =>
          d.kind === 'decision' &&
          k.kind !== 'skill' &&
          d.id !== k.id &&
          d.createdAt > k.createdAt &&
          sameSubject(d, k),
      );
      if (newer) reasons.push(`a newer decision may replace it: ${newer.title}`);
      if (reasons.length) out.push({ entry: k, reasons });
    }
    return out;
  }

  private async changeSince(
    project: ProjectRecord,
    k: KnowledgeRecord,
    head: string,
    paths: readonly string[],
  ): Promise<string | null> {
    if (!k.confirmedAt || k.confirmedAt === head) return null;
    const diff = await git(
      project.repositoryPath,
      ['diff', '--numstat', '--no-renames', '-z', k.confirmedAt, head],
      { allowFailure: true },
    );
    if (diff.exitCode !== 0) return null; // the commit is gone (rewritten history): nothing to compare
    let lines = 0;
    for (const row of diff.stdout.split('\0')) {
      const [added, removed, path] = row.split('\t');
      if (path && matchesAny(path, k.appliesTo)) lines += (Number(added) || 0) + (Number(removed) || 0);
    }
    if (lines < MIN_CHANGED_LINES) return null;
    const tree = await readTree(project.repositoryPath, head);
    const own = paths.filter((p) => matchesAny(p, k.appliesTo)).map((p) => tree.get(p)!);
    const contents = await readBlobs(
      project.repositoryPath,
      own.filter((f) => f.size < 1_000_000).map((f) => f.oid),
    );
    const total = own.reduce((n, f) => n + (contents.get(f.oid)?.split('\n').length ?? 0), 0);
    // A changed line counts twice, once removed and once added.
    return lines / 2 > total * CHANGED_A_LOT
      ? `the files it describes changed a lot since it was last confirmed (${lines} lines)`
      : null;
  }

  // ---------- skills ----------

  private async available(project: ProjectRecord) {
    const none = { skills: [], invalid: [] };
    const [starter, own] = await Promise.all([
      factorySkills(this.deps.skillsDir),
      projectSkills(project.repositoryPath, project.defaultBranch).catch(() => none),
    ]);
    return { skills: [...starter.skills, ...own.skills], invalid: [...starter.invalid, ...own.invalid] };
  }
  private async imported(projectId: string) {
    return (await this.deps.store.listKnowledge({ projectId, kind: 'skill' })).filter(
      (k) => k.skill && k.status !== 'deleted',
    );
  }

  /** The starter skills and the project's own, and what this project uses of them. */
  async skills(projectId: string) {
    const project = await this.deps.service.getProject(projectId);
    const { skills, invalid } = await this.available(project);
    const imported = await this.imported(projectId);
    return {
      invalid,
      skills: skills.map((s) => {
        const k = imported.find((e) => e.skill!.manifest.id === s.manifest.id);
        return {
          ...s.manifest,
          origin: s.origin,
          checksum: s.checksum,
          text: s.text,
          used: k
            ? {
                knowledgeId: k.id,
                version: k.skill!.manifest.version,
                status: k.status,
                origin: k.skill!.origin,
              }
            : null,
          update: !!k && k.skill!.origin === s.origin && s.manifest.version > k.skill!.manifest.version,
        };
      }),
    };
  }

  /** Use a skill in a project, or move to its newer version. */
  async importSkill(projectId: string, input: unknown, actor: string): Promise<KnowledgeRecord> {
    const { id, origin, checksum } = SkillImportSchema.parse(input);
    const project = await this.deps.service.getProject(projectId);
    const { skills, invalid } = await this.available(project);
    const skill = skills.find((s) => s.manifest.id === id && s.origin === origin);
    if (!skill)
      throw new FactoryError(
        'VALIDATION_FAILED',
        invalid.find((s) => s.id === id && s.origin === origin)?.reason ??
          `there is no ${origin} skill ${id}`,
      );
    if (checksum !== undefined && checksum !== skill.checksum)
      throw new FactoryError('INVALID_TRANSITION', `skill ${id} changed after you read it: read it again`);
    const content = skillContent(skill);
    const provenance = { skill: id, version: skill.manifest.version, origin, checksum: skill.checksum };
    const at = await this.deps.service.targetHead(projectId);
    const existing = (await this.imported(projectId)).find((k) => k.skill!.manifest.id === id);
    if (!existing) {
      const entry = await this.deps.store.createKnowledge({
        projectId,
        ...content,
        status: 'active',
        source: 'human',
        provenance,
        confirmedAt: at,
        createdBy: actor,
      });
      await this.publish(
        this.event('knowledge.created', projectId, actor, {
          knowledgeId: entry.id,
          kind: 'skill',
          title: entry.title,
          ...provenance,
        }),
      );
      return entry;
    }
    const old = existing.skill!;
    if (old.checksum === skill.checksum && existing.status === 'active') return existing;
    if (old.checksum !== skill.checksum && skill.manifest.version <= old.manifest.version)
      throw new FactoryError(
        'VALIDATION_FAILED',
        `skill ${id} changed without a new version (${skill.manifest.version}, in use: ${old.manifest.version}): raise the version`,
      );
    const entry = await this.deps.store.updateKnowledge(
      existing.id,
      { ...content, status: 'active', provenance, confirmedAt: at },
      { author: actor, reason: `skill version ${skill.manifest.version}` },
    );
    await this.publish(
      this.event('knowledge.updated', projectId, actor, {
        knowledgeId: entry.id,
        title: entry.title,
        ...provenance,
      }),
    );
    return entry;
  }

  // ---------- instruction files ----------

  /** AGENTS.md and CLAUDE.md as they should be, next to what the default branch has. */
  private async instructionFiles(projectId: string) {
    const project = await this.deps.service.getProject(projectId);
    const sha = (await this.deps.service.targetHead(projectId)) ?? project.defaultBranch;
    const tree = await readTree(project.repositoryPath, sha);
    const present = INSTRUCTION_FILES.flatMap((f) => tree.get(f) ?? []);
    const contents = await readBlobs(
      project.repositoryPath,
      present.map((f) => f.oid),
    );
    const knowledge = (await this.deps.store.listKnowledge({ projectId, status: 'active' }))
      .filter((k) => !isExpired(k))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const text = withoutLocalDetails(
      instructionText({
        name: project.name,
        description: project.description,
        gates: project.gates,
        setup: project.sandbox.setup ?? [],
        rules: project.quality.architecture.mode === 'off' ? [] : project.quality.architecture.rules,
        tests: project.quality.tests.matrix,
        knowledge,
      }),
      project,
    );
    const files = INSTRUCTION_FILES.map((path) => {
      const file = tree.get(path);
      const now = file ? contents.get(file.oid)! : null;
      const content = withManagedSection(now, sectionFor(path, text), path);
      return {
        path,
        content,
        state:
          now === content
            ? ('current' as const)
            : now === null
              ? ('missing' as const)
              : now.includes('software-factory:begin')
                ? ('outdated' as const)
                : ('unmanaged' as const),
      };
    });
    return { sha, files };
  }

  /** Whether the files still say what the project knowledge says. Changes nothing. */
  async instructions(projectId: string) {
    const { files } = await this.instructionFiles(projectId);
    return { upToDate: files.every((f) => f.state === 'current'), files };
  }

  /** Bring the files up to date as a task: checked, reviewed and approved like any change. */
  async proposeInstructions(projectId: string, actor: string): Promise<TaskRecord> {
    const made = await this.instructionFiles(projectId);
    const files: GeneratedFile[] = made.files.map(({ path, content }) => ({ path, content }));
    return this.deps.service.proposeGeneratedChange(
      projectId,
      {
        title: 'Update the instructions for agents',
        objective:
          'Write AGENTS.md and CLAUDE.md from the conventions, decisions, checks and rules of this project',
        kind: 'docs',
        criteria: [
          'The text between the markers states the conventions, decisions and checks of the project correctly',
          'Nothing outside the markers changed, and there is no credential or local path',
        ],
        files,
        from: { sha: made.sha },
      },
      actor,
    );
  }
}

const skillContent = (s: Skill) => ({
  kind: 'skill' as const,
  title: s.manifest.name,
  body: s.text,
  appliesTo: s.manifest.triggers.paths,
  roles: s.manifest.triggers.roles,
  taskKinds: s.manifest.triggers.taskKinds,
  tags: [`skill:${s.manifest.id}`.slice(0, 40)],
  skill: { manifest: s.manifest, origin: s.origin, checksum: s.checksum, scripts: s.scripts },
});

/** The same files and at least half of the words in the shorter title. */
function sameSubject(a: KnowledgeRecord, b: KnowledgeRecord): boolean {
  const places =
    (!a.appliesTo.length && !b.appliesTo.length) || scopeOverlaps(a.appliesTo, b.appliesTo).length > 0;
  if (!places) return false;
  const [x, y] = [words(a.title), words(b.title)];
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared > 0 && shared >= Math.min(x.size, y.size) / 2;
}

/** This text is committed to a repository others read. */
function withoutLocalDetails(text: string, project: ProjectRecord): string {
  return redactSecrets(text)
    .replaceAll(`${project.repositoryPath}/`, '')
    .replaceAll(project.repositoryPath, '.')
    .replaceAll(homedir(), '~');
}
