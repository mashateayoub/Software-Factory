import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, posix } from 'node:path';
import { readBlobs, readTree } from '@factory/code-index';
import {
  FactoryError,
  artifactFileName,
  type CommandEvidence,
  type Deployment,
  type Environment,
  type ReadinessCheck,
  type Release,
  type ReleaseArtifact,
  type ReleaseEntry,
  type ReleaseEvidence,
} from '@factory/contracts';
import {
  changelog,
  destructiveStatements,
  isMigration,
  isNewer,
  proposeVersion,
  releaseBlockers,
  releaseReadiness,
  rollbackPlan,
} from '@factory/domain';
import { evaluateGateCommand } from '@factory/policy-engine';
import { minimalEnv, redactSecrets, runProcess, tail } from '@factory/provider-sdk';
import {
  composeFindings,
  composeWritablePaths,
  containerExecutor,
  hostExecutor,
  runGates,
  scanBillOfMaterials,
  unavailableGates,
} from '@factory/quality-gates';
import { FACTORY_AUTHOR, git, pushTag, remoteTag, type WorkspaceManager } from '@factory/workspace-manager';
import { makeEvent, type EventBus } from './events.js';
import { editedRelease, type FactoryStore, type ProjectRecord } from './store.js';

export interface DeliveryDeps {
  store: FactoryStore;
  workspaces: WorkspaceManager;
  bus: EventBus;
  artifactRoot: string;
  /** Docker binary (tests). */
  docker?: string;
  /** Asks an address whether it is healthy (tests). */
  probe?: (url: string) => Promise<boolean>;
  /** Pause between health checks. */
  probeEveryMs?: number;
}

/** The tree of an empty repository: a first release is compared with nothing. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const MAX_COMMITS = 1_000;
const SBOM = 'sbom.cdx.json';
/** Where a deployed release finds its artifacts, next to its files. */
const ARTIFACT_DIR = 'release-artifacts';

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
const answers = (url: string) =>
  fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5_000) }).then(
    (r) => r.ok,
    () => false,
  );

/** Prepares releases and puts approved ones on a staging environment. Both run as durable jobs. */
export class DeliveryWorkflow {
  /** Releases whose tag is being made now, so that nobody takes one over while that runs. */
  private readonly publishing = new Set<string>();
  constructor(private readonly deps: DeliveryDeps) {}

  private namespace(p: ProjectRecord) {
    return `${p.slug}-${p.id.slice(0, 8)}`;
  }
  private async project(id: string): Promise<ProjectRecord> {
    const p = await this.deps.store.getProject(id);
    if (!p) throw new FactoryError('NOT_FOUND', `project ${id} not found`);
    return p;
  }
  private event(
    type: Parameters<typeof makeEvent>[0],
    projectId: string,
    actor: string,
    payload: Record<string, unknown>,
  ) {
    return makeEvent(type, { projectId, correlationId: randomUUID() }, actor, payload);
  }

  // ---------- releases ----------

  /** The last release of the factory, else the newest version tag the branch contains. */
  private async previous(
    project: ProjectRecord,
    sha: string,
  ): Promise<{ version: string; sha: string } | null> {
    const own = (await this.deps.store.listReleases(project.id)).filter((r) => r.state === 'RELEASED').at(-1);
    if (own) return { version: own.version, sha: own.sha };
    const tags = await git(
      project.repositoryPath,
      [
        'tag',
        '--merged',
        sha,
        '--list',
        'v*',
        '--sort=-v:refname',
        '--format=%(refname:strip=2) %(*objectname)%(objectname)',
      ],
      { allowFailure: true },
    );
    for (const line of tags.stdout.split('\n')) {
      const m = /^v(\d+\.\d+\.\d+) ([0-9a-f]{40})/.exec(line);
      if (m) return { version: m[1]!, sha: m[2]! };
    }
    return null;
  }

  private async entries(project: ProjectRecord, from: string | null, sha: string) {
    const format = '--format=%H%x1f%s%x1f%(trailers:key=Factory-Task,valueonly,separator=%x2C)%x1f%b%x1e';
    const out = await git(project.repositoryPath, [
      'log',
      '--no-merges',
      '--reverse',
      `-${MAX_COMMITS}`,
      format,
      from ? `${from}..${sha}` : sha,
    ]);
    const entries: Array<ReleaseEntry & { body: string }> = [];
    for (const raw of out.stdout
      .split('\x1e')
      .map((x) => x.trim())
      .filter(Boolean)) {
      const [commit, subject, ids, body] = raw.split('\x1f');
      const task = ids ? await this.deps.store.getTask(ids.split(',')[0]!.trim()).catch(() => null) : null;
      const own = task?.projectId === project.id ? task : null;
      const [reviews, approvals] = own
        ? await Promise.all([
            this.deps.store.listReviews(own.id),
            this.deps.store.listApprovals({ taskId: own.id }),
          ])
        : [[], []];
      entries.push({
        commit: commit!,
        subject: subject!,
        body: body ?? '',
        taskId: own?.id ?? null,
        taskKey: own?.key ?? null,
        kind: own?.kind ?? null,
        reviewed: reviews.length > 0,
        approvedBy: approvals.filter((a) => a.status === 'approved').at(-1)?.decidedBy ?? null,
        requirementIds: own?.requirementIds ?? [],
      });
    }
    return entries;
  }

  async create(projectId: string, actor: string, version?: string): Promise<Release> {
    const project = await this.project(projectId);
    if (project.archivedAt)
      throw new FactoryError('INVALID_TRANSITION', `${project.name} is archived: restore it first`);
    const { store } = this.deps;
    const open = (await store.listReleases(projectId)).find((r) =>
      ['PREPARING', 'REVIEW_PENDING', 'PUBLISHING'].includes(r.state),
    );
    if (open)
      throw new FactoryError(
        'INVALID_TRANSITION',
        `release ${open.version} is still ${open.state}: decide it first`,
      );
    const sha = (
      await git(project.repositoryPath, ['rev-parse', '--verify', `${project.defaultBranch}^{commit}`])
    ).stdout.trim();
    const previous = await this.previous(project, sha);
    if (previous?.sha === sha)
      throw new FactoryError('VALIDATION_FAILED', `nothing changed since ${previous.version}`);
    const proposal = proposeVersion(
      previous?.version ?? null,
      await this.entries(project, previous?.sha ?? null, sha),
    );
    const chosen = version ?? proposal.version;
    if (previous && !isNewer(chosen, previous.version))
      throw new FactoryError('VALIDATION_FAILED', `version ${chosen} is not newer than ${previous.version}`);
    const now = new Date().toISOString();
    const release: Release = {
      id: randomUUID(),
      projectId,
      version: chosen,
      previousVersion: previous?.version ?? null,
      state: 'PREPARING',
      fromSha: previous?.sha ?? null,
      sha,
      changelog: '',
      rollback: '',
      artifacts: [],
      evidence: null,
      readiness: [],
      reason: null,
      createdBy: actor,
      decidedBy: null,
      decidedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const e = this.event('release.created', projectId, actor, {
      version: chosen,
      previous: previous?.version ?? null,
      sha,
    });
    await store.createRelease(release, e, {
      type: 'prepare_release',
      subjectId: release.id,
      idempotencyKey: `release:${release.id}`,
    });
    this.deps.bus.publish(e);
    return release;
  }

  /** Collect everything a person needs to decide. Runs again from the start after an interruption. */
  async prepare(id: string): Promise<Release> {
    const { store, workspaces } = this.deps;
    const r = await store.getRelease(id);
    if (!r) throw new FactoryError('NOT_FOUND', `release ${id} not found`);
    if (r.state !== 'PREPARING') return r;
    const project = await this.project(r.projectId);
    const repo = project.repositoryPath;
    const dir = join(this.deps.artifactRoot, this.namespace(project), 'releases', r.id);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });

    const entries = await this.entries(project, r.fromSha, r.sha);
    const [before, after] = [
      r.fromSha ? await readTree(repo, r.fromSha) : new Map<string, never>(),
      await readTree(repo, r.sha),
    ];
    const added = [...after.values()].filter((f) => isMigration(f.path) && !before.has(f.path));
    const texts = await readBlobs(
      repo,
      added.map((f) => f.oid),
    );
    const migrations = added.map((f) => ({
      path: f.path,
      destructive: destructiveStatements(texts.get(f.oid)!),
    }));

    const snapshot = await workspaces.snapshot({
      projectSlug: this.namespace(project),
      repoPath: repo,
      ref: r.sha,
      name: `release-${r.version}`,
      owner: `release:${r.id}`,
    });
    try {
      const base = r.fromSha ?? EMPTY_TREE;
      const patch = (await git(repo, ['diff', '--no-color', '--no-ext-diff', base, r.sha])).stdout;
      const gates = await runGates({
        workspacePath: snapshot.path,
        commands: project.gates,
        artifactDir: join(dir, 'gates'),
        sandbox: project.sandbox,
        patch,
        scanners: project.scanners,
        acceptedFindings: await store.listAcceptedFindings(project.id),
        change: { repoPath: repo, base, head: r.sha },
        quality: {
          ...project.quality,
          // A first release has nothing to compare with: what every task was allowed to leave as it was
          // is named, and does not stop it.
          architecture:
            project.quality.architecture.mode === 'block' && !r.fromSha
              ? { ...project.quality.architecture, mode: 'warn' }
              : project.quality.architecture,
          // A person accepts a weakened test in its task. Here it is named, for changes without a task.
          tests: {
            ...project.quality.tests,
            weakened: project.quality.tests.weakened === 'off' ? 'off' : 'warn',
          },
        },
        scannerCacheDir: join(this.deps.artifactRoot, '_scanners'),
        ...(this.deps.docker ? { docker: this.deps.docker } : {}),
      });
      const missing = unavailableGates(gates);
      if (missing.length)
        throw new FactoryError('GATE_UNAVAILABLE', missing.map((g) => g.summary).join('; '));
      // On the host, a command can change the files it checks: what is built has to be the commit.
      const mutated = await workspaces.dirtyPaths(snapshot);
      if (mutated.length) {
        await workspaces.resetToHead(snapshot);
        gates.push({
          gate: 'C',
          status: 'FAILED',
          summary: `gate commands modified the code under test (${mutated.slice(0, 10).join(', ')}); the changes were discarded. Use check modes (e.g. prettier --check), not write modes.`,
          blocking: true,
          evidence: [],
        });
      }
      const artifacts: ReleaseArtifact[] = [];
      const build = project.delivery.build.length
        ? await this.build(project, snapshot.path, dir, artifacts)
        : null;
      const sbom = await scanBillOfMaterials(
        { repoPath: repo, sha: r.sha },
        { scratchRoot: dir, ...(this.deps.docker ? { docker: this.deps.docker } : {}) },
      );
      if (sbom) {
        await writeFile(join(dir, SBOM), sbom);
        artifacts.push(await this.artifact(SBOM, join(dir, SBOM)));
      }
      const { reason } = proposeVersion(r.previousVersion, entries);
      const evidence: ReleaseEvidence = {
        entries: entries.map(({ body: _, ...x }) => x),
        gates: gates.map((g) => ({
          gate: g.gate,
          status: g.status,
          summary: g.summary,
          blocking: g.blocking,
          ...(g.findings ? { findings: g.findings } : {}),
        })),
        build,
        migrations,
        versionReason: reason,
      };
      const patchRecord = {
        changelog: changelog(r.version, entries),
        rollback: rollbackPlan(r.version, r.previousVersion, migrations),
        artifacts,
        evidence,
      };
      const readiness = this.readiness(project, { ...r, ...patchRecord }, evidence);
      const e = this.event('release.prepared', project.id, 'factory', {
        version: r.version,
        ready: !releaseBlockers(readiness).length,
        artifacts: artifacts.map(({ name, sha256 }) => ({ name, sha256 })),
      });
      const done = await store.transitionRelease(
        id,
        'PREPARING',
        { ...patchRecord, readiness, state: 'REVIEW_PENDING' },
        e,
      );
      this.deps.bus.publish(e);
      return done;
    } finally {
      await workspaces.releaseSnapshot(snapshot).catch(() => undefined);
    }
  }

  private readiness(project: ProjectRecord, r: Release, evidence: ReleaseEvidence): ReadinessCheck[] {
    return releaseReadiness(r, evidence, {
      artifacts: project.delivery.artifacts,
      build: project.delivery.build.length > 0,
      tests: project.gates.some((g) => g.gate === 'D'),
    });
  }

  private async artifact(name: string, path: string): Promise<ReleaseArtifact> {
    return { name, path, sha256: await sha256(path), bytes: (await stat(path)).size };
  }

  /** Build in the same isolated container as the gates, from the released commit. */
  private async build(
    project: ProjectRecord,
    source: string,
    dir: string,
    artifacts: ReleaseArtifact[],
  ): Promise<CommandEvidence> {
    const argv = project.delivery.build;
    const policy = evaluateGateCommand(argv);
    const evidence = (exitCode: number | null, o: Partial<CommandEvidence> = {}): CommandEvidence => ({
      name: 'build',
      argv,
      exitCode,
      durationMs: 0,
      timedOut: false,
      stdoutTail: '',
      stderrTail: '',
      ...o,
    });
    if (policy.decision !== 'allow') return evidence(null, { stderrTail: `policy: ${policy.reason}` });
    const setup =
      project.sandbox.mode === 'container' && project.sandbox.setup
        ? evaluateGateCommand(project.sandbox.setup)
        : null;
    if (setup && setup.decision !== 'allow')
      return evidence(null, { stderrTail: `policy: setup command: ${setup.reason}` });
    const container =
      project.sandbox.mode === 'container'
        ? await containerExecutor(
            source,
            { ...project.sandbox, services: undefined }, // for tests; a build that needs one is not repeatable
            this.deps.docker ? { docker: this.deps.docker } : {},
          )
        : null;
    const executor = container ?? hostExecutor(source);
    try {
      if (container?.setup && container.setup.exitCode !== 0)
        return evidence(container.setup.exitCode, {
          stderrTail: `setup failed: ${tail(container.setup.stderr, 2000)}`,
        });
      const r = await executor.exec(argv, { timeoutMs: 1_800_000 });
      if (r.exitCode === 0)
        for (const path of project.delivery.artifacts) {
          const to = join(dir, 'artifacts', artifactFileName(path));
          await mkdir(join(dir, 'artifacts'), { recursive: true });
          if (!(await executor.collect(path, to))) continue;
          if ((await stat(to)).isDirectory()) {
            // One file with one checksum; fixed order, times and owner make it repeatable.
            const tar = await runProcess(
              [
                'tar',
                '--sort=name',
                '--mtime=@0',
                '--owner=0',
                '--group=0',
                '--numeric-owner',
                '-cf',
                `${to}.tar`,
                '-C',
                to,
                '.',
              ],
              { env: minimalEnv(), timeoutMs: 600_000 },
            );
            if (tar.exitCode !== 0)
              throw new FactoryError('WORKSPACE_ERROR', `packing ${path} failed: ${tar.stderr.slice(-300)}`);
            await rm(to, { recursive: true });
            artifacts.push(await this.artifact(path, `${to}.tar`));
          } else artifacts.push(await this.artifact(path, to));
        }
      return evidence(r.exitCode, {
        durationMs: r.durationMs,
        timedOut: r.timedOut,
        stdoutTail: redactSecrets(tail(r.stdout, 3000)),
        stderrTail: redactSecrets(tail(r.stderr, 2000)),
      });
    } finally {
      await executor.close();
    }
  }

  async edit(
    id: string,
    actor: string,
    patch: { version?: string | undefined; rollback?: string | undefined },
  ) {
    const r = await this.get(id);
    if (r.state !== 'REVIEW_PENDING' || !r.evidence)
      throw new FactoryError('INVALID_TRANSITION', `release ${r.version} is ${r.state}`);
    if (patch.version && r.previousVersion && !isNewer(patch.version, r.previousVersion))
      throw new FactoryError(
        'VALIDATION_FAILED',
        `version ${patch.version} is not newer than ${r.previousVersion}`,
      );
    const version = patch.version ?? r.version;
    const next = {
      ...r,
      version,
      rollback: patch.rollback ?? r.rollback,
      changelog: changelog(version, r.evidence.entries),
    };
    const e = this.event('release.edited', r.projectId, actor, { from: r.version, ...patch });
    const saved = await this.deps.store.transitionRelease(
      id,
      'REVIEW_PENDING',
      {
        version,
        rollback: next.rollback,
        changelog: next.changelog,
        readiness: this.readiness(await this.project(r.projectId), next, r.evidence),
      },
      e,
    );
    this.deps.bus.publish(e);
    return saved;
  }

  async get(id: string): Promise<Release> {
    const r = await this.deps.store.getRelease(id);
    if (!r) throw new FactoryError('NOT_FOUND', `release ${id} not found`);
    return r;
  }

  /** The files are exactly those that were examined: anything else needs a new release. */
  private async assertIntact(r: Release) {
    for (const a of r.artifacts)
      if ((await sha256(a.path).catch(() => null)) !== a.sha256)
        throw new FactoryError(
          'POLICY_VIOLATION',
          `artifact ${a.name} of ${r.version} is missing or was changed after it was prepared: prepare the release again`,
        );
  }

  /**
   * A person releases exactly the prepared commit and artifacts: an annotated tag names them. The release
   * is reserved before the tag exists, so it cannot be edited or rejected while it becomes public. When
   * publishing was interrupted, approving again finishes it.
   */
  async approve(id: string, actor: string, seen?: string): Promise<Release> {
    const r = await this.get(id);
    if (r.state !== 'REVIEW_PENDING' && r.state !== 'PUBLISHING')
      throw new FactoryError('INVALID_TRANSITION', `release ${r.version} is ${r.state}`);
    // `seen` is `updatedAt` of what the person read: a rollback plan written since is not approved with it.
    if (seen !== undefined && r.updatedAt !== seen)
      throw new FactoryError('INVALID_TRANSITION', editedRelease(r.version));
    const blockers = releaseBlockers(r.readiness);
    if (blockers.length)
      throw new FactoryError(
        'VALIDATION_FAILED',
        `${r.version} is not ready: ${blockers.map((b) => `${b.check} (${b.detail})`).join('; ')}`,
      );
    if (this.publishing.has(id))
      throw new FactoryError('INVALID_TRANSITION', `release ${r.version} is being published`);
    this.publishing.add(id);
    try {
      // One that is already reserved may be public: its tag names the checksums, and a deployment compares.
      if (r.state === 'REVIEW_PENDING') await this.assertIntact(r);
      const project = await this.project(r.projectId);
      await this.ownTag(project, r); // a tag of somebody else: nothing changes
      if (r.state === 'PUBLISHING') return await this.publish(project, r);
      const e = this.event('release.approved', r.projectId, actor, { version: r.version, sha: r.sha });
      const reserved = await this.deps.store.transitionRelease(
        id,
        'REVIEW_PENDING',
        { state: 'PUBLISHING', decidedBy: actor, decidedAt: new Date().toISOString() },
        e,
        r.updatedAt, // an edit since it was read above
      );
      this.deps.bus.publish(e);
      return await this.publish(project, reserved);
    } finally {
      this.publishing.delete(id);
    }
  }

  /** The tag of a release when it exists. Anybody else's tag of that name is never touched. */
  private async ownTag(project: ProjectRecord, r: Release): Promise<string | null> {
    const tag = `v${r.version}`;
    const out = await git(project.repositoryPath, [
      'for-each-ref',
      '--format=%(objectname) %(contents)',
      `refs/tags/${tag}`,
    ]);
    if (!out.stdout.trim()) return null;
    if (!out.stdout.includes(`Factory-Release: ${r.id}`))
      throw new FactoryError('VALIDATION_FAILED', `the tag ${tag} already exists: choose another version`);
    return out.stdout.slice(0, out.stdout.indexOf(' '));
  }

  private async publish(project: ProjectRecord, r: Release): Promise<Release> {
    const repo = project.repositoryPath;
    const tag = `v${r.version}`;
    const remote = project.integration.mode === 'pull-request' ? project.integration.remote : null;
    try {
      if (!(await this.ownTag(project, r)))
        await git(repo, [
          ...FACTORY_AUTHOR,
          'tag',
          '--annotate',
          '--cleanup=verbatim',
          '-m',
          `${tag}\n\n${r.changelog}\n\n${r.artifacts.map((a) => `${a.sha256}  ${a.name}`).join('\n')}\n\nApproved-by: ${r.decidedBy}\nFactory-Release: ${r.id}`,
          tag,
          r.sha,
        ]);
      if (remote) await pushTag({ repoPath: repo, remote, tag });
    } catch (e) {
      if (!(await this.isPublic(project, r, remote, e as Error))) {
        await this.takeBack(project, r, e as Error);
        throw e;
      }
    }
    const e = this.event('release.published', r.projectId, r.decidedBy ?? 'factory', {
      version: r.version,
      sha: r.sha,
      tag,
    });
    const done = await this.deps.store.transitionRelease(r.id, 'PUBLISHING', { state: 'RELEASED' }, e);
    this.deps.bus.publish(e);
    return done;
  }

  /** After an error: did the tag reach the remote all the same? Not knowing leaves the release reserved. */
  private async isPublic(project: ProjectRecord, r: Release, remote: string | null, cause: Error) {
    if (!remote) return false;
    const there = await remoteTag({ repoPath: project.repositoryPath, remote, tag: `v${r.version}` }).catch(
      () => undefined,
    );
    if (there === undefined)
      throw new FactoryError(
        'WORKSPACE_ERROR',
        `${cause.message}. It is not known whether v${r.version} reached ${remote}, so the release stays reserved: approve it again to finish`,
      );
    return there !== null && there === (await this.ownTag(project, r).catch(() => null));
  }

  /** Nothing became public: the tag goes, and the release can be edited, rejected or approved again. */
  private async takeBack(project: ProjectRecord, r: Release, cause: Error) {
    const own = await this.ownTag(project, r).catch(() => null);
    // Only the very tag that was looked at.
    if (own) await git(project.repositoryPath, ['update-ref', '-d', `refs/tags/v${r.version}`, own]);
    const e = this.event('release.unpublished', r.projectId, 'factory', {
      version: r.version,
      reason: redactSecrets(cause.message).slice(0, 1000),
    });
    await this.deps.store.transitionRelease(
      r.id,
      'PUBLISHING',
      { state: 'REVIEW_PENDING', decidedBy: null, decidedAt: null },
      e,
    );
    this.deps.bus.publish(e);
  }

  async reject(id: string, actor: string, reason: string | null): Promise<Release> {
    const r = await this.get(id);
    if (!['REVIEW_PENDING', 'PREPARING'].includes(r.state))
      throw new FactoryError('INVALID_TRANSITION', `release ${r.version} is ${r.state}`);
    const e = this.event('release.rejected', r.projectId, actor, { version: r.version, reason });
    const done = await this.deps.store.transitionRelease(
      id,
      r.state,
      { state: 'REJECTED', reason, decidedBy: actor, decidedAt: new Date().toISOString() },
      e,
    );
    this.deps.bus.publish(e);
    return done;
  }

  // ---------- deployments ----------

  private environment(project: ProjectRecord, name: string): Environment {
    const env = project.delivery.environments.find((e) => e.name === name);
    if (!env) throw new FactoryError('NOT_FOUND', `${project.name} has no environment named ${name}`);
    return env;
  }

  /** The release an environment is running, as far as the factory knows. */
  private async running(projectId: string, environment: string): Promise<Deployment | null> {
    return (
      (await this.deps.store.listDeployments(projectId))
        .filter((d) => d.environment === environment && d.state === 'HEALTHY')
        .sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? ''))
        .at(-1) ?? null
    );
  }

  /**
   * What gate G checked and where a failure goes back to depend on the settings of the environment and on
   * the release that was running when the deployment was asked for. Says so when one of them changed.
   */
  private async changedSince(d: Deployment): Promise<string | null> {
    const project = await this.project(d.projectId);
    const env = project.delivery.environments.find((e) => e.name === d.environment);
    const same = env && (Object.keys(env) as Array<keyof Environment>).every((k) => env[k] === d.config[k]);
    if (!same) return `the settings of ${d.environment} changed since they were checked for this request`;
    const now = (await this.running(d.projectId, d.environment))?.releaseId ?? null;
    if (now === d.previousReleaseId) return null;
    const version = now ? (await this.get(now)).version : 'nothing';
    return `${d.environment} runs ${version} now, which is not what this request was checked against`;
  }

  /** Gate G: is everything in place to deploy this release, and to undo it? */
  private async gateG(
    project: ProjectRecord,
    r: Release,
    env: Environment,
    previous: Release | null,
  ): Promise<ReadinessCheck[]> {
    const out: ReadinessCheck[] = [];
    const check = (name: string, status: ReadinessCheck['status'], detail: string, required = true) =>
      out.push({ check: name, status, detail, required });
    const intact = await this.assertIntact(r).then(
      () => null,
      (e: Error) => e.message,
    );
    check(
      'Artifacts',
      intact ? 'failed' : 'ok',
      intact ?? `${r.artifacts.length} unchanged since the release`,
    );
    const tree = await readTree(project.repositoryPath, r.sha);
    const file = tree.get(posix.normalize(env.composeFile));
    if (!file)
      check('Deployment configuration', 'missing', `${env.composeFile} does not exist in ${r.version}`);
    else {
      const text = (await readBlobs(project.repositoryPath, [file.oid])).get(file.oid)!;
      const unsafe = composeFindings(env.composeFile, text).filter((f) => f.severity === 'critical');
      check(
        'Deployment configuration',
        unsafe.length ? 'failed' : 'ok',
        unsafe.length ? unsafe.map((f) => f.detail).join('; ') : env.composeFile,
      );
      // A path the commit does not have is made by Docker and filled by the application.
      const paths = composeWritablePaths(text).map((w) => ({
        what: `${w.source} (service ${w.service})`,
        path: posix.join(posix.dirname(file.path), w.source).replace(/\/$/, ''),
      }));
      const committed = (p: string) =>
        p === '.' || [...tree.keys()].some((f) => f === p || f.startsWith(`${p}/`));
      const own = (p: string) => p === ARTIFACT_DIR || p.startsWith(`${ARTIFACT_DIR}/`);
      const lost = paths.filter((p) => !committed(p.path) && !own(p.path));
      const shared = paths.filter((p) => committed(p.path));
      check(
        'Saved files',
        lost.length ? 'failed' : shared.length ? 'note' : 'ok',
        lost.length
          ? `${lost.map((p) => p.what).join(', ')} would be kept in the folder of this release, so the next release starts without it. Use a named volume`
          : shared.length
            ? `what the application writes to ${shared.map((p) => p.what).join(', ')} stays with this release; the next one starts from the repository`
            : 'nothing is kept in the folder of a release',
        lost.length > 0,
      );
    }
    if (env.envFile) {
      const there = (await stat(env.envFile).catch(() => null))?.isFile();
      check(
        'Environment settings',
        there ? 'ok' : 'missing',
        there
          ? 'the env file exists; the factory does not read it'
          : 'the env file does not exist on this machine',
      );
    } else check('Environment settings', 'note', 'no env file', false);
    check('Health check', 'ok', `${env.healthUrl}, for at most ${Math.round(env.healthTimeoutMs / 1000)} s`);
    const lost = r.evidence?.migrations.filter((m) => m.destructive.length) ?? [];
    check(
      'Database',
      lost.length ? 'note' : 'ok',
      lost.length
        ? `cannot be undone by going back: ${lost.map((m) => m.path).join(', ')}`
        : 'can stay in place when going back',
      false,
    );
    check(
      'Rollback',
      'ok',
      previous
        ? `${previous.version} is restored if this is unhealthy`
        : 'first deployment: it is stopped if unhealthy',
    );
    return out;
  }

  async requestDeployment(releaseId: string, environment: string, actor: string): Promise<Deployment> {
    const r = await this.get(releaseId);
    if (r.state !== 'RELEASED')
      throw new FactoryError(
        'INVALID_TRANSITION',
        `only a released version can be deployed; ${r.version} is ${r.state}`,
      );
    const project = await this.project(r.projectId);
    const env = this.environment(project, environment);
    const last = await this.running(project.id, env.name);
    const previous = last ? await this.get(last.releaseId) : null;
    const now = new Date().toISOString();
    const d: Deployment = {
      id: randomUUID(),
      projectId: project.id,
      releaseId,
      environment: env.name,
      config: env,
      state: 'APPROVAL_PENDING',
      readiness: await this.gateG(project, r, env, previous),
      previousReleaseId: previous?.id ?? null,
      log: '',
      reason: null,
      requestedBy: actor,
      decidedBy: null,
      decidedAt: null,
      finishedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const e = this.event('deployment.requested', project.id, actor, {
      version: r.version,
      environment: env.name,
    });
    await this.deps.store.createDeployment(d, e);
    this.deps.bus.publish(e);
    return d;
  }

  async decideDeployment(
    id: string,
    decision: 'approve' | 'reject',
    actor: string,
    reason: string | null,
  ): Promise<Deployment> {
    const { store } = this.deps;
    const d = await store.getDeployment(id);
    if (!d) throw new FactoryError('NOT_FOUND', `deployment ${id} not found`);
    if (d.state !== 'APPROVAL_PENDING')
      throw new FactoryError('INVALID_TRANSITION', `this deployment is ${d.state}`);
    const r = await this.get(d.releaseId);
    const at = { decidedBy: actor, decidedAt: new Date().toISOString(), reason };
    if (decision === 'approve') {
      const blockers = releaseBlockers(d.readiness);
      if (blockers.length)
        throw new FactoryError(
          'VALIDATION_FAILED',
          `not ready: ${blockers.map((b) => `${b.check} (${b.detail})`).join('; ')}`,
        );
      const busy = (await store.listDeployments(d.projectId)).some(
        (x) => x.environment === d.environment && x.state === 'DEPLOYING',
      );
      if (busy)
        throw new FactoryError('INVALID_TRANSITION', `another deployment to ${d.environment} is running`);
      const changed = await this.changedSince(d);
      if (changed)
        throw new FactoryError('INVALID_TRANSITION', `${changed}. Reject this request and make a new one`);
    }
    const e = this.event(
      decision === 'approve' ? 'deployment.approved' : 'deployment.rejected',
      d.projectId,
      actor,
      {
        version: r.version,
        environment: d.environment,
        reason,
      },
    );
    const next = await store.transitionDeployment(
      id,
      'APPROVAL_PENDING',
      {
        ...at,
        state: decision === 'approve' ? 'DEPLOYING' : 'REJECTED',
        ...(decision === 'reject' ? { finishedAt: at.decidedAt } : {}),
      },
      e,
      decision === 'approve'
        ? { type: 'deploy_release', subjectId: id, idempotencyKey: `deployment:${id}` }
        : undefined,
    );
    this.deps.bus.publish(e);
    return next;
  }

  /**
   * Deploy, check, and keep or restore. Every step can run again: a job that resumes after a restart
   * starts the same release again, which Docker treats as "already there".
   */
  async deploy(id: string): Promise<Deployment> {
    const { store } = this.deps;
    const d = await store.getDeployment(id);
    if (!d) throw new FactoryError('NOT_FOUND', `deployment ${id} not found`);
    if (d.state !== 'DEPLOYING') return d;
    const project = await this.project(d.projectId);
    const env = d.config; // exactly what was checked and approved
    const r = await this.get(d.releaseId);
    await this.assertIntact(r);
    const log: string[] = [];
    const finish = async (state: Deployment['state'], reason: string | null) => {
      const e = this.event('deployment.finished', d.projectId, 'factory', {
        version: r.version,
        environment: d.environment,
        state,
        reason,
      });
      const done = await store.transitionDeployment(
        id,
        'DEPLOYING',
        {
          state,
          reason,
          log: redactSecrets(log.join('\n')).slice(-20_000),
          finishedAt: new Date().toISOString(),
        },
        e,
      );
      this.deps.bus.publish(e);
      return done;
    };
    // Asked again while this deployment holds the environment: one that finished just before the approval
    // was recorded would otherwise be undone by going back too far.
    const changed = await this.changedSince(d);
    if (changed) return finish('FAILED', `${changed}. Nothing was started: make a new request`);
    const why = await this.start(project, env, r, log);
    if (!why) return finish('HEALTHY', null);
    log.push((await this.compose(project, env, r, ['logs', '--no-color', '--tail', '100'])).stdout);
    const previous = d.previousReleaseId ? await this.get(d.previousReleaseId) : null;
    if (!previous) {
      const down = await this.compose(project, env, r, ['down']);
      log.push(down.stdout, down.stderr);
      return finish('FAILED', `${why}. It was the first deployment, so it was stopped`);
    }
    const broken = await this.start(project, env, previous, log);
    return broken
      ? finish('FAILED', `${why}. Going back to ${previous.version} failed as well: ${broken}`)
      : finish('ROLLED_BACK', `${why}. ${previous.version} runs again`);
  }

  private releaseDir(project: ProjectRecord, env: Environment, r: Release) {
    return join(
      this.deps.artifactRoot,
      this.namespace(project),
      'deployments',
      env.name,
      `${r.version}-${r.id.slice(0, 8)}`,
    );
  }

  private compose(project: ProjectRecord, env: Environment, r: Release, args: string[]) {
    const dir = this.releaseDir(project, env, r);
    return runProcess(
      [
        this.deps.docker ?? 'docker',
        ...(env.dockerContext ? ['--context', env.dockerContext] : []),
        'compose',
        '--project-name',
        `factory-${project.id.slice(0, 8)}-${env.name}`,
        '--file',
        join(dir, env.composeFile),
        ...(env.envFile ? ['--env-file', env.envFile] : []),
        ...args,
      ],
      {
        cwd: dir,
        env: minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG', 'SSH_AUTH_SOCK'], { RELEASE_VERSION: r.version }),
        timeoutMs: 1_800_000,
      },
    );
  }

  /** What tells Docker what to run. Containers may be able to write to the folder it is in. */
  private async instructions(env: Environment, dir: string): Promise<string> {
    const hash = createHash('sha256');
    for (const p of [env.composeFile, posix.join(posix.dirname(env.composeFile), '.env')]) {
      const text = await readFile(join(dir, p)).catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return null;
        throw e;
      });
      hash.update(text ? `${text.length}\0` : 'none\0').update(text ?? '');
    }
    return hash.digest('hex');
  }

  /**
   * The folder a release runs from. It is made once and never replaced: running containers may use it, and
   * an application may have saved files in it. Returns why it cannot be used, or null.
   */
  private async checkout(project: ProjectRecord, env: Environment, r: Release): Promise<string | null> {
    const dir = this.releaseDir(project, env, r);
    const seal = `${dir}.sha256`;
    if (await stat(dir).catch(() => null))
      return (await readFile(seal, 'utf8')) === (await this.instructions(env, dir))
        ? null
        : `${env.composeFile} or its .env file was changed in the folder of ${r.version}, so it was not started`;
    // Prepared beside it and moved at the end: an interrupted copy is never taken for a complete one.
    const part = `${dir}.part`;
    await rm(part, { recursive: true, force: true });
    await mkdir(part, { recursive: true });
    const tar = `${dir}.tar`;
    await git(project.repositoryPath, ['archive', '--format=tar', `--output=${tar}`, r.sha]);
    const unpack = await runProcess(['tar', '-xf', tar, '-C', part], {
      env: minimalEnv(),
      timeoutMs: 600_000,
    });
    await rm(tar, { force: true });
    if (unpack.exitCode !== 0) throw new FactoryError('WORKSPACE_ERROR', `unpacking ${r.version} failed`);
    // This folder is the factory's. Whatever the repository has there goes first: a link would lead the
    // copy to another place on this machine.
    const artifacts = join(part, ARTIFACT_DIR);
    await rm(artifacts, { recursive: true, force: true });
    await mkdir(artifacts);
    for (const a of r.artifacts) await copyFile(a.path, join(artifacts, basename(a.path)));
    await writeFile(seal, await this.instructions(env, part));
    await rename(part, dir);
    return null;
  }

  /** Put one release on the environment. Returns why it is not healthy, or null. */
  private async start(
    project: ProjectRecord,
    env: Environment,
    r: Release,
    log: string[],
  ): Promise<string | null> {
    const unusable = await this.checkout(project, env, r);
    if (unusable) return unusable;
    const up = await this.compose(project, env, r, ['up', '--detach', '--build', '--remove-orphans']);
    log.push(`# ${r.version}`, tail(up.stdout, 4000), tail(up.stderr, 4000));
    if (up.exitCode !== 0) return `${r.version} did not start`;
    const probe = this.deps.probe ?? answers;
    const until = Date.now() + env.healthTimeoutMs;
    const pause = Math.min(this.deps.probeEveryMs ?? 2_000, env.healthTimeoutMs / 4);
    // Two good answers in a row: one can come from the version that is being replaced. A first one that
    // came in time is always followed by the second question, however slow the answers are.
    for (let good = 0; good === 1 || Date.now() < until;) {
      good = (await probe(env.healthUrl)) ? good + 1 : 0;
      if (good >= 2) return null;
      await new Promise((ok) => setTimeout(ok, pause));
    }
    return `${r.version} was not healthy within ${Math.round(env.healthTimeoutMs / 1000)} s`;
  }

  /** The job gave up (e.g. Docker stayed unreachable): say so instead of leaving it "in progress". */
  async abandon(type: 'prepare_release' | 'deploy_release', id: string, message: string) {
    const e = (projectId: string, payload: Record<string, unknown>) =>
      this.event(
        type === 'prepare_release' ? 'release.failed' : 'deployment.finished',
        projectId,
        'job-worker',
        payload,
      );
    if (type === 'prepare_release') {
      const r = await this.deps.store.getRelease(id);
      if (r?.state === 'PREPARING')
        await this.deps.store.transitionRelease(
          id,
          'PREPARING',
          { state: 'FAILED', reason: message },
          e(r.projectId, { version: r.version, reason: message }),
        );
      return;
    }
    const d = await this.deps.store.getDeployment(id);
    if (d?.state === 'DEPLOYING')
      await this.deps.store.transitionDeployment(
        id,
        'DEPLOYING',
        {
          state: 'FAILED',
          reason: `${message}. Check ${d.environment} by hand: it may run either version`,
          finishedAt: new Date().toISOString(),
        },
        e(d.projectId, { environment: d.environment, state: 'FAILED', reason: message }),
      );
  }

  /** The bill of materials of a release, to read or download. */
  async sbom(id: string): Promise<string> {
    const a = (await this.get(id)).artifacts.find((x) => x.name === SBOM);
    if (!a) throw new FactoryError('NOT_FOUND', 'this release has no bill of materials');
    return readFile(a.path, 'utf8');
  }
}
