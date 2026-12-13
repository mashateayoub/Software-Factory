import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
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
    const docker = this.deps.docker ? { docker: this.deps.docker } : {};
    try {
      for (const f of base.files) {
        await mkdir(dirname(join(path, f.path)), { recursive: true });
        await writeFile(join(path, f.path), f.content);
      }
      if (base.needsLockfile)
        await writeFile(
          join(path, 'package-lock.json'),
          await writeLockfile(await readFile(join(path, 'package.json'), 'utf8'), {
            scratchRoot: scratch,
            image: base.sandbox.image,
            ...docker,
          }),
        );
      await git(path, ['init', '-q', '-b', r.defaultBranch]);
      await git(path, ['add', '-A']);
      await git(path, [...FACTORY_AUTHOR, 'commit', '-q', '-m', 'Project baseline']);
      const commit = (await git(path, ['rev-parse', 'HEAD'])).stdout.trim();
      const sandbox = {
        mode: this.deps.sandboxMode ?? ('container' as const),
        memoryMb: 2048,
        cpus: 2,
        pidsLimit: 512,
        ...base.sandbox,
      };
      const gates = await runGates({
        workspacePath: path,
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
      const project = await this.deps.service.createProject(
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
      // The folder was missing or empty before, so all of its content is ours.
      await rm(path, { recursive: true, force: true });
      if (existed) await mkdir(path);
      throw e;
    }
  }
}
