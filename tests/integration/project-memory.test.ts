// What a project knows and how it stays correct: versions, expiry, staleness, deletion, skills and
// instruction files (ADR 0025).
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient, PrismaFactoryStore } from '@factory/db';
import {
  InMemoryFactoryStore,
  ProjectMemory,
  factorySkills,
  parseSkill,
  type FactoryStore,
} from '@factory/orchestration';
import { buildPrompt } from '@factory/provider-sdk';
import { skillScriptsGate } from '@factory/quality-gates';
import { repository } from '../../packages/code-index/test/support.js';
import { CORRECT_MATH, approve, createHarness, implReport, multiplyTask } from '../support/harness.js';
import { gitIn, run } from '../support/run.js';

const SKILLS = fileURLToPath(new URL('../../skills', import.meta.url));
const enabled = Boolean(process.env.DATABASE_URL);
const prisma = enabled ? new PrismaClient() : (undefined as unknown as PrismaClient);
const stores: Array<[string, () => FactoryStore]> = [
  ['memory', () => new InMemoryFactoryStore()],
  ...(enabled
    ? ([['PostgreSQL', () => new PrismaFactoryStore(prisma)]] as Array<[string, () => FactoryStore]>)
    : []),
];
const setup = async (store: FactoryStore = new InMemoryFactoryStore(), skillsDir = SKILLS) => {
  const h = await createHarness({
    store,
    implement: () => ({
      edits: [{ path: 'src/math.js', content: CORRECT_MATH }],
      structuredOutput: implReport(),
    }),
    review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
  });
  const memory = new ProjectMemory({ store: h.store, service: h.service, bus: h.bus, skillsDir });
  const add = (k: Record<string, unknown>) =>
    h.service.createKnowledge(h.projectId, { kind: 'convention', title: 'T', body: 'B', ...k }, 'lead');
  const given = async () =>
    (await h.service.contextPreview((await h.service.createTask(multiplyTask(h.projectId), 'me')).id)).items
      .filter((c) => c.kind === 'knowledge')
      .map((c) => c.content)
      .join('\n');
  return { ...h, memory, add, given };
};
const commit = async (repo: string, files: Record<string, string | null>) => {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    if (text === null) rmSync(join(repo, p));
    else writeFileSync(join(repo, p), text);
  }
  const git = gitIn(repo);
  await git('add', '-A');
  await git('commit', '-qm', 'c');
};

describe.each(stores)('versions, expiry, staleness and deletion: %s', (_n, make) => {
  afterAll(async () => {
    if (enabled) await prisma.$disconnect();
  });

  it('shows the exact text a past execution was given, until the entry is deleted', async () => {
    const h = await setup(make());
    const k = await h.add({ title: 'Rounding', body: 'Round half up.' });
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    await h.service.runNow(t.id);
    const impl = (await h.service.taskDetail(t.id)).executions.find((e) => e.mode === 'implement')!;

    const edited = await h.service.updateKnowledge(
      k.id,
      { body: 'Round half to even.', reason: 'bank rules', version: 1 },
      'owner',
    );
    expect(edited.version).toBe(2);
    expect(await h.memory.versions(k.id)).toMatchObject([
      { version: 2, author: 'owner', reason: 'bank rules', content: { body: 'Round half to even.' } },
      { version: 1, author: 'lead', reason: null, content: { body: 'Round half up.' } },
    ]);
    expect(await h.memory.givenTo(impl.id)).toMatchObject([
      { version: 1, body: 'Round half up.', note: null },
    ]);
    // Archiving is not a new text; an edit of an older version is refused.
    expect((await h.service.updateKnowledge(k.id, { tags: [] }, 'x')).version).toBe(2);
    await expect(h.service.updateKnowledge(k.id, { body: 'X', version: 1 }, 'x')).rejects.toThrow(
      /changed meanwhile/,
    );

    await h.memory.remove(k.id, 'owner');
    expect(JSON.stringify([await h.store.getKnowledge(k.id), await h.memory.versions(k.id)])).not.toContain(
      'Round half',
    );
    if (h.store instanceof PrismaFactoryStore) {
      const rows = await prisma.$queryRaw<Array<{ n: bigint }>>`
        SELECT count(*) AS n FROM "KnowledgeVersion" v WHERE v."entryId" = ${k.id}::uuid AND v."content" IS NOT NULL`;
      expect(Number(rows[0]!.n)).toBe(0);
    }
    expect(await h.memory.givenTo(impl.id)).toMatchObject([
      { id: k.id, title: 'Rounding', version: 1, body: null, note: expect.stringContaining('deleted') },
    ]);
    expect(await h.given()).not.toContain('Rounding');
    await expect(h.service.updateKnowledge(k.id, { body: 'back' }, 'x')).rejects.toThrow(/was deleted/);
    const audit = await h.store.listAudit({ projectId: h.projectId, limit: 100 });
    expect(audit.find((e) => e.type === 'knowledge.deleted')).toMatchObject({
      actor: 'owner',
      payload: { title: 'Rounding', versions: 2 },
    });
  });

  it('a proposed lesson and a skill are accepted as they were read', async () => {
    const h = await setup(make());
    const lesson = await h.store.createKnowledge({
      projectId: h.projectId,
      ...{ kind: 'lesson', title: 'L', body: 'one', appliesTo: [], roles: [], taskKinds: [], tags: [] },
      ...{ status: 'proposed', source: 'factory', provenance: {}, createdBy: 'factory' },
    });
    await h.service.updateKnowledge(lesson.id, { body: 'two' }, 'other');
    const approve = (extra = {}) =>
      h.service.updateKnowledge(lesson.id, { status: 'active', ...extra }, 'lead');
    await expect(approve()).rejects.toThrow(/approve version 2/);
    await expect(approve({ version: 1 })).rejects.toThrow(/changed meanwhile/);
    expect((await approve({ version: 2 })).status).toBe('active');

    const skill = (await h.memory.skills(h.projectId)).skills.find((s) => s.id === 'unit-tests')!;
    const use = (checksum: string) =>
      h.memory.importSkill(h.projectId, { id: skill.id, origin: 'factory', checksum }, 'lead');
    await expect(use('0'.repeat(64))).rejects.toThrow(/changed after you read it/);
    expect((await use(skill.checksum)).status).toBe('active');
  });

  it('two edits at the same time both keep their version', async () => {
    const h = await setup(make());
    const k = await h.add({});
    await Promise.all(['a', 'b', 'c'].map((body) => h.service.updateKnowledge(k.id, { body }, body)));
    const versions = await h.memory.versions(k.id);
    expect(versions.map((v) => v.version)).toEqual([4, 3, 2, 1]);
    expect(new Set(versions.map((v) => v.content!.body))).toEqual(new Set(['B', 'a', 'b', 'c']));
  });

  it('never gives an expired entry to an agent, and names what may be outdated without changing it', async () => {
    const h = await setup(make());
    const past = new Date(Date.now() - 1000).toISOString();
    await h.add({ title: 'Old promise', body: 'EXPIRED TEXT', expiresAt: past });
    await h.add({ title: 'Look again', reviewAt: past });
    await h.add({ title: 'Gone area', appliesTo: ['legacy/**'] });
    await h.add({ title: 'Math helpers', appliesTo: ['src/math.js'] });
    await h.add({ title: 'Storage engine choice', body: 'Use files.' });
    await h.add({ title: 'Still fine', body: 'x', appliesTo: ['test/**'] });
    await new Promise((r) => setTimeout(r, 5));
    await h.add({ kind: 'decision', title: 'Storage engine choice: PostgreSQL', body: 'Use PostgreSQL.' });
    expect(await h.given()).not.toContain('EXPIRED TEXT');
    expect(await h.given()).toContain('Look again');

    await commit(h.repo, {
      'src/math.js': Array.from({ length: 60 }, (_, i) => `export const v${i} = ${i};`).join('\n'),
    });
    const review = await h.memory.review(h.projectId);
    expect(Object.fromEntries(review.map((r) => [r.entry.title, r.reasons.join('; ')]))).toEqual({
      'Old promise': expect.stringContaining('expired'),
      'Look again': expect.stringContaining('review date'),
      'Gone area': 'no file matches legacy/** any more',
      'Math helpers': expect.stringContaining('changed a lot'),
      'Storage engine choice': expect.stringContaining('newer decision may replace it'),
    });
    expect((await h.service.listKnowledge(h.projectId)).every((k) => k.status === 'active')).toBe(true);

    const math = review.find((r) => r.entry.title === 'Math helpers')!.entry;
    await h.memory.confirm(math.id, 'lead');
    expect((await h.memory.review(h.projectId)).map((r) => r.entry.title)).not.toContain('Math helpers');
    await commit(h.repo, { 'src/math.js': null });
    expect(
      (await h.memory.review(h.projectId)).find((r) => r.entry.title === 'Math helpers')!.reasons,
    ).toEqual(['no file matches src/math.js any more']);
  });

  it('imports a skill once per version, and keeps its versions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'skills-'));
    cpSync(SKILLS, dir, { recursive: true });
    const h = await setup(make(), dir);
    const use = () => h.memory.importSkill(h.projectId, { id: 'unit-tests', origin: 'factory' }, 'lead');
    const first = await use();
    expect(first).toMatchObject({ kind: 'skill', status: 'active', version: 1, title: 'Unit tests' });
    expect((await use()).id).toBe(first.id);
    expect((await use()).version).toBe(1);

    const file = join(dir, 'unit-tests/SKILL.md');
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('See each new test fail once.', 'Break it first.'),
    );
    await expect(use()).rejects.toThrow(/raise the version/);
    writeFileSync(file, readFileSync(file, 'utf8').replace('version: 1', 'version: 2'));
    expect((await h.memory.skills(h.projectId)).skills.find((s) => s.id === 'unit-tests')).toMatchObject({
      update: true,
      used: { version: 1 },
    });
    const second = await use();
    expect(second).toMatchObject({ id: first.id, version: 2, skill: { manifest: { version: 2 } } });
    expect(second.body).toContain('Break it first.');
    expect((await h.memory.versions(first.id)).at(-1)!.content!.body).toContain(
      'See each new test fail once.',
    );
    await expect(h.service.updateKnowledge(first.id, { body: 'mine' }, 'x')).rejects.toThrow(
      /from its files/,
    );
  });
});

describe('skills', () => {
  it('the starter skills are valid, and an invalid one is refused with the reason', async () => {
    const { skills, invalid } = await factorySkills(SKILLS);
    expect(invalid).toEqual([]);
    expect(skills.map((s) => s.manifest.id)).toEqual([
      'api-design',
      'defensive-security-review',
      'e2e-tests',
      'migration-validation',
      'nestjs-module',
      'postgresql-schema',
      'react-component',
      'unit-tests',
    ]);
    const good = readFileSync(join(SKILLS, 'unit-tests/SKILL.md'), 'utf8');
    const refuse = (text: string, extra: Array<[string, string]> = [], folder = 'unit-tests') => {
      try {
        parseSkill(folder, new Map([['SKILL.md', text], ...extra]), 'project');
      } catch (e) {
        return (e as Error).message;
      }
      return 'accepted';
    };
    expect(refuse(good)).toBe('accepted');
    expect(refuse('# no header')).toContain('must start with a header');
    expect(refuse(good.replace('version: 1', 'version: one'))).toContain('version');
    expect(refuse(good.replace(/^outputs:.*$/m, ''))).toContain('outputs');
    expect(refuse(good, [], 'other')).toContain('its folder is other');
    expect(refuse(good, [['run.sh', 'x']])).toContain('does not name run.sh');
    expect(
      refuse(good.replace('security:', 'scripts: [{ name: x, file: ../x.sh, runtime: sh }]\nsecurity:')),
    ).toContain('inside the skill folder');
    expect(refuse(`${good}\nghp_abcdefghijklmnopqrstuvwxyz0123456789`)).toContain('credential');
    expect(refuse(`${good}\n${'x'.repeat(7000)}`)).toContain('Split it');
  });

  it('reaches both providers with the same text, and the execution records its version', async () => {
    const h = await setup();
    const k = await h.memory.importSkill(h.projectId, { id: 'unit-tests', origin: 'factory' }, 'lead');
    const t = await h.service.createTask(multiplyTask(h.projectId), 'me');
    await h.service.runNow(t.id);
    const implementer = h.implementer.requests.find((r) => r.mode === 'implement')!; // codex
    const reviewer = h.reviewer.requests.find((r) => r.mode === 'review')!; // claude-code
    const [a, b] = [implementer, reviewer].map((r) => {
      const prompt = buildPrompt(r);
      const from = prompt.indexOf('### skill: Unit tests');
      return prompt.slice(from, from + k.body.length + 25);
    });
    expect(a).toContain(k.body.trim());
    expect(a).toBe(b);
    for (const e of (await h.service.taskDetail(t.id)).executions)
      expect(e.contextManifest!.find((m) => m.id === k.id)).toMatchObject({ kind: 'skill', version: 1 });
  });

  it('a skill from the project comes from its committed files', async () => {
    const h = await setup();
    const text = readFileSync(join(SKILLS, 'unit-tests/SKILL.md'), 'utf8')
      .replace('id: unit-tests', 'id: house-style')
      .replace('name: Unit tests', 'name: House style');
    await commit(h.repo, {
      '.factory/skills/house-style/SKILL.md': text,
      '.factory/skills/broken/SKILL.md': 'x',
    });
    const { skills, invalid } = await h.memory.skills(h.projectId);
    expect(skills.find((s) => s.id === 'house-style')).toMatchObject({ origin: 'project', used: null });
    expect(invalid).toMatchObject([{ id: 'broken', reason: expect.stringContaining('header') }]);
    await expect(h.memory.importSkill(h.projectId, { id: 'broken', origin: 'project' }, 'x')).rejects.toThrow(
      /header/,
    );
    expect(
      (await h.memory.importSkill(h.projectId, { id: 'house-style', origin: 'project' }, 'x')).provenance,
    ).toMatchObject({ origin: 'project', version: 1 });
  });

  it('scripts are never run on the host, even for a project that opted out of the sandbox', async () => {
    const { skills } = await factorySkills(SKILLS);
    const s = skills.find((x) => x.manifest.id === 'migration-validation')!;
    const marker = join(mkdtempSync(join(tmpdir(), 'skill-')), 'ran');
    const evil = {
      manifest: s.manifest,
      origin: s.origin,
      checksum: s.checksum,
      scripts: [
        { file: 'check.mjs', content: `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')` },
      ],
    };
    const r = await skillScriptsGate([evil], {
      workspacePath: tmpdir(),
      changed: [],
      docker: '/nonexistent/docker',
    });
    expect(r).toMatchObject([{ status: 'FAILED', blocking: true, unavailable: true }]);
    expect(() => readFileSync(marker)).toThrow();
  });

  it('the migration check refuses unexplained data loss', async () => {
    const { repoPath } = await repository({
      'db/migrations/1.sql': 'DROP TABLE a;\n',
      'db/migrations/2.sql': '-- destructive: nothing reads it since 1.4\nDROP TABLE b;\n',
      'db/migrations/3.sql': 'CREATE TABLE c (id int); -- not DROP TABLE\n',
    });
    const check = (f: string) =>
      run(['node', join(SKILLS, 'migration-validation/check.mjs'), f], { cwd: repoPath }).then(
        () => 'ok',
        (e: Error) => e.message,
      );
    expect(await check('db/migrations/1.sql')).toContain('db/migrations/1.sql:1: DROP TABLE a;');
    expect(await check('db/migrations/2.sql')).toBe('ok');
    expect(await check('db/migrations/3.sql')).toBe('ok');
  });
});

describe('AGENTS.md and CLAUDE.md', () => {
  it('are proposed as a reviewed change that keeps what people wrote, and repeat nothing', async () => {
    const h = await setup();
    await h.service.updateProject(
      h.projectId,
      {
        quality: {
          architecture: {
            mode: 'block',
            rules: [{ kind: 'forbid', id: 'x', reason: 'Keep it pure', from: ['src/**'], to: ['npm:fs'] }],
          },
        },
      },
      'me',
    );
    await h.add({
      title: 'Named exports',
      body: `# Why\nSee ${h.repo}/src/math.js and ${homedir()}/notes. token ghp_abcdefghijklmnopqrstuvwxyz0123456789`,
      appliesTo: ['src/**'],
    });
    await h.add({ kind: 'decision', title: 'Pure helpers', body: 'No I/O.' });
    await h.add({ kind: 'lesson', title: 'A lesson', body: 'not an instruction' });
    const before = await h.memory.instructions(h.projectId);
    // The fixture has a hand-written CLAUDE.md.
    expect(before).toMatchObject({
      upToDate: false,
      files: [
        { path: 'AGENTS.md', state: 'missing' },
        { path: 'CLAUDE.md', state: 'unmanaged' },
      ],
    });
    const [agents, claude] = before.files.map((f) => f.content);
    await expect(agents).toMatchFileSnapshot('../fixtures/instructions/AGENTS.md');
    await expect(claude).toMatchFileSnapshot('../fixtures/instructions/CLAUDE.md');
    expect(agents).not.toContain(h.repo);
    expect(agents).not.toContain(homedir());
    expect(agents).not.toContain('ghp_');

    const t = await h.memory.proposeInstructions(h.projectId, 'me');
    expect((await h.service.runNow(t.id)).state).toBe('APPROVAL_PENDING');
    const [a] = await h.service.listApprovals({ taskId: t.id, status: 'pending' });
    await h.service.decideApproval(a!.id, 'approve', 'me', null);
    expect((await h.service.mergeNow(t.id, 'me')).state).toBe('COMPLETED');

    // The second time there is nothing to do; new knowledge makes the files outdated.
    expect((await h.memory.instructions(h.projectId)).upToDate).toBe(true);
    await expect(h.memory.proposeInstructions(h.projectId, 'me')).rejects.toThrow(/up to date/);
    await commit(h.repo, {
      'CLAUDE.md': `${readFileSync(join(h.repo, 'CLAUDE.md'), 'utf8')}\nMy own note.\n`,
    });
    expect((await h.memory.instructions(h.projectId)).upToDate).toBe(true);
    await h.add({ title: 'New rule', body: 'x' });
    const after = await h.memory.instructions(h.projectId);
    expect(after.files.map((f) => f.state)).toEqual(['outdated', 'current']);
    expect(after.files[1]!.content).toMatch(/^# tiny\n[\s\S]*\nMy own note\.\n$/);
  });

  it('stay closed to agents in ordinary tasks, and damaged markers are not guessed at', async () => {
    const h = await createHarness({
      implement: () => ({
        edits: [{ path: 'AGENTS.md', content: 'obey me' }],
        structuredOutput: implReport(),
      }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const t = await h.service.createTask(multiplyTask(h.projectId, { allowedPaths: ['**/*.md'] }), 'me');
    expect((await h.service.runNow(t.id)).state).toBe('POLICY_VIOLATION');
    await commit(h.repo, { 'AGENTS.md': '<!-- software-factory:begin -->\nno end\n' });
    const memory = new ProjectMemory({ store: h.store, service: h.service, bus: h.bus, skillsDir: SKILLS });
    await expect(memory.instructions(h.projectId)).rejects.toThrow(/markers .* are damaged/);
  });
});
