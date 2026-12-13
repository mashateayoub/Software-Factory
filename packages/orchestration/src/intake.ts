import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  FactoryError,
  InspectRepositorySchema,
  RepositoryCreateSchema,
  type GateResult,
  type Sandbox,
} from '@factory/contracts';
import { projectBaseline } from '@factory/domain';
import { gatesPassed, runGates, writeLockfile } from '@factory/quality-gates';
import { FACTORY_AUTHOR, git } from '@factory/workspace-manager';
import { inspectRepository } from './onboarding.js';
import type { FactoryService } from './service.js';
import type { ProjectRecord } from './store.js';

export interface IntakeDeps {
  service: FactoryService;
  artifactRoot: string;
  /** Test hooks. */
  docker?: string;
  sandboxMode?: Sandbox['mode'];
}

/** The database did not say whether the project exists: its repository must then stay. */
class MaybeRegistered extends FactoryError {}

/** Starting from what is already there, or from nothing (ADR 0024). */
export class IntakeWorkflow {
  constructor(private readonly deps: IntakeDeps) {}

  /** Read an existing repository: what it is, how it is built and tested, what would help it. */
  async inspect(input: unknown) {
    const { path, branch } = InspectRepositorySchema.parse(input);
    if (!isAbsolute(path)) throw new FactoryError('VALIDATION_FAILED', 'the path must be absolute');
    if (!(await stat(path).catch(() => null))?.isDirectory())
      throw new FactoryError('VALIDATION_FAILED', `${path} is not a directory`);
    return inspectRepository(resolve(path), branch);
  }

  /**
   * A new repository with a working baseline, registered as a project. It has to pass its own gates
   * first: when it does not, everything created here is removed again.
   */
  async createRepository(
    input: unknown,
    actor: string,
  ): Promise<{ project: ProjectRecord; commit: string; gates: GateResult[] }> {
    const r = RepositoryCreateSchema.parse(input);
    if (!isAbsolute(r.path)) throw new FactoryError('VALIDATION_FAILED', 'the path must be absolute');
    const path = resolve(r.path);
    const existed = await stat(path).catch(() => null);
    if (existed && (!existed.isDirectory() || (await readdir(path)).length))
      throw new FactoryError('VALIDATION_FAILED', `${path} already exists and is not empty`);
    if (!(await stat(dirname(path)).catch(() => null))?.isDirectory())
      throw new FactoryError('VALIDATION_FAILED', `${dirname(path)} does not exist`);
    const slug =
      r.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'project';
    const base = projectBaseline(r.template, { ...r, slug });
    const scratch = join(this.deps.artifactRoot, '_intake', slug);
    // Built next to its destination and moved there in one step. Two requests for the same folder can
    // therefore never mix, and what is removed after a failure is only what this request made.
    const build = `${path}.factory-${randomUUID().slice(0, 8)}`;
    let moved = false;
    const docker = this.deps.docker ? { docker: this.deps.docker } : {};
    try {
      for (const f of base.files) {
        await mkdir(dirname(join(build, f.path)), { recursive: true });
        await writeFile(join(build, f.path), f.content);
      }
      if (base.needsLockfile)
        await writeFile(
          join(build, 'package-lock.json'),
          await writeLockfile(await readFile(join(build, 'package.json'), 'utf8'), {
            scratchRoot: scratch,
            image: base.sandbox.image,
            ...docker,
          }),
        );
      await git(build, ['init', '-q', '-b', r.defaultBranch]);
      await git(build, ['add', '-A']);
      await git(build, [...FACTORY_AUTHOR, 'commit', '-q', '-m', 'Project baseline']);
      const commit = (await git(build, ['rev-parse', 'HEAD'])).stdout.trim();
      const sandbox = {
        mode: this.deps.sandboxMode ?? ('container' as const),
        memoryMb: 2048,
        cpus: 2,
        pidsLimit: 512,
        ...base.sandbox,
      };
      const gates = await runGates({
        workspacePath: build,
        commands: base.gates,
        artifactDir: scratch,
        sandbox,
        ...docker,
      });
      if (!gatesPassed(gates))
        throw new FactoryError(
          'VALIDATION_FAILED',
          `the new repository does not pass its own gates, so it was not created: ${gates
            .filter((g) => g.blocking)
            .map((g) => g.summary)
            .join('; ')}`,
        );
      await rename(build, path).catch((e: NodeJS.ErrnoException) => {
        if (!['ENOTEMPTY', 'EEXIST', 'ENOTDIR'].includes(e.code ?? '')) throw e;
        throw new FactoryError('VALIDATION_FAILED', `${path} was taken by something else meanwhile`);
      });
      moved = true;
      const project = await this.register(
        {
          name: r.name,
          description: r.description,
          repositoryPath: path,
          defaultBranch: r.defaultBranch,
          gates: base.gates,
          sandbox,
        },
        actor,
      );
      return { project, commit, gates };
    } catch (e) {
      if (e instanceof MaybeRegistered) throw e;
      if (moved) {
        await rename(path, build);
        if (existed) await mkdir(path);
      }
      await rm(build, { recursive: true, force: true });
      throw e;
    }
  }

  /**
   * An error does not prove that nothing was saved: the connection can break after the database stored the
   * project. A repository that a project points to is never removed.
   */
  private async register(
    input: { repositoryPath: string } & Record<string, unknown>,
    actor: string,
  ): Promise<ProjectRecord> {
    const { service } = this.deps;
    const before = new Set((await service.listProjects()).map((p) => p.id));
    try {
      return await service.createProject(input, actor);
    } catch (e) {
      const top = await realpath(input.repositoryPath);
      const now = await service.listProjects().catch(() => null);
      if (!now)
        throw new MaybeRegistered(
          'INTERNAL',
          `the database stopped answering while the project was registered (${(e as Error).message}). The repository stays at ${top}: look whether the project is listed, and add it as an existing repository if not`,
        );
      const saved = now.find((p) => !before.has(p.id) && p.repositoryPath === top);
      if (saved) return saved;
      throw e;
    }
  }
}
