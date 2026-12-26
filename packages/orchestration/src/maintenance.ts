import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  FactoryError,
  MaintenanceInputSchema,
  type PackageUpdate,
  type ScannerFinding,
  type TaskWorkflow,
  type WorkflowId,
} from '@factory/contracts';
import { TERMINAL_STATES, WORKFLOWS } from '@factory/domain';
import {
  outdatedPackages,
  readNpmProject,
  releaseNotes,
  scanCommit,
  updatePackages,
} from '@factory/quality-gates';
import { git } from '@factory/workspace-manager';
import { toMaterials } from './materials.js';
import type { FactoryService } from './service.js';
import type { FactoryStore, ProjectRecord, TaskRecord } from './store.js';

export interface MaintenanceDeps {
  store: FactoryStore;
  service: FactoryService;
  artifactRoot: string;
  /** Test hooks. */
  docker?: string;
  fetcher?: typeof fetch;
  updatePackages?: typeof updatePackages;
}

const NPM_IMAGE = 'node:20-bookworm';

/**
 * Looking after existing software (ADR 0024). A workflow only prepares a task: what it must prove is
 * checked by gates, and the review and the approval are the same as for a feature.
 */
export class MaintenanceWorkflow {
  constructor(private readonly deps: MaintenanceDeps) {}

  private async head(project: ProjectRecord): Promise<string> {
    const r = await git(project.repositoryPath, [
      'rev-parse',
      '--verify',
      `refs/heads/${project.defaultBranch}^{commit}`,
    ]);
    return r.stdout.trim();
  }
  private scanOptions(project: ProjectRecord) {
    return {
      scratchRoot: join(this.deps.artifactRoot, '_maintenance', project.id),
      cacheDir: join(this.deps.artifactRoot, '_scanners'),
      buildImages: project.scanners.infrastructure.buildImages === true,
      ...(this.deps.docker ? { docker: this.deps.docker } : {}),
    };
  }

  /** Newer versions of the direct dependencies, grouped as they should be updated. Changes nothing. */
  async outdated(projectId: string) {
    const project = await this.deps.service.getProject(projectId);
    const npm = await readNpmProject(project.repositoryPath, await this.head(project));
    return outdatedPackages(npm, this.deps.fetcher);
  }

  /** Every scanner over the default branch, whatever the project's gate settings are. Changes nothing. */
  async scan(projectId: string) {
    const project = await this.deps.service.getProject(projectId);
    const sha = await this.head(project);
    const r = await scanCommit({ repoPath: project.repositoryPath, sha }, this.scanOptions(project));
    const rank = { critical: 0, high: 1, medium: 2, low: 3 };
    return { sha, ...r, findings: r.findings.sort((a, b) => rank[a.severity] - rank[b.severity]) };
  }

  async start(projectId: string, input: unknown, actor: string): Promise<TaskRecord> {
    const m = MaintenanceInputSchema.parse(input);
    const project = await this.deps.service.getProject(projectId);
    const def = WORKFLOWS[m.workflow];
    if (def.needsTests && !project.gates.some((g) => g.gate === 'D'))
      throw new FactoryError(
        'VALIDATION_FAILED',
        `${def.title.toLowerCase()}: this project has no test command (gate D), so nothing could be proven. Add one first`,
      );
    const common = {
      projectId,
      kind: def.kind,
      acceptanceCriteria: def.criteria,
      planning: 'none' as const,
    };
    const description = (text: string) => `${text}\n\n${def.instructions}`;
    const workflow: TaskWorkflow = { id: def.id, version: def.version };

    switch (m.workflow) {
      case 'bug-fix':
      case 'refactoring':
        return this.deps.service.createTask(
          {
            ...common,
            title: m.title,
            objective: m.title,
            description: description(m.description),
            allowedPaths: m.allowedPaths,
          },
          actor,
          undefined,
          { workflow, ...(m.workflow === 'bug-fix' ? { materials: toMaterials(m.documents) } : {}) },
        );
      case 'incident-report': {
        const slug =
          m.title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 60) || randomUUID().slice(0, 8);
        const path = `docs/incidents/${new Date().toISOString().slice(0, 10)}-${slug}.md`;
        return this.deps.service.createTask(
          {
            ...common,
            title: m.title,
            objective: `Write the incident report ${path}`,
            description: description(m.description),
            allowedPaths: [path],
          },
          actor,
          undefined,
          { workflow, materials: toMaterials(m.documents) },
        );
      }
      case 'dependency-update':
        return this.update(project, 'dependency-update', m.packages, workflow, actor);
      case 'security-patch': {
        const sha = await this.head(project);
        const scan = await scanCommit(
          { repoPath: project.repositoryPath, sha },
          this.scanOptions(project),
          m.finding.scan,
        );
        if (scan.problems.length)
          throw new FactoryError('GATE_UNAVAILABLE', `the scan did not run: ${scan.problems[0]!.reason}`);
        const finding = scan.findings.find((f) => f.id === m.finding.id && f.subject === m.finding.subject);
        if (!finding)
          throw new FactoryError(
            'VALIDATION_FAILED',
            `the scanner does not report ${m.finding.id} in ${m.finding.subject} on ${project.defaultBranch}`,
          );
        if (finding.scan === 'dependencies') {
          if (!m.to)
            throw new FactoryError(
              'VALIDATION_FAILED',
              `say which version of ${finding.subject} fixes ${finding.id}`,
            );
          return this.update(
            project,
            'security-patch',
            [{ name: finding.subject, to: m.to }],
            { ...workflow, finding },
            actor,
            finding,
          );
        }
        return this.deps.service.createTask(
          {
            ...common,
            title: `Fix ${finding.id} in ${finding.subject}`.slice(0, 200),
            objective: `Remove the cause of this finding: ${finding.detail}`,
            description: description(`Reported by the ${finding.scan} scan, ${finding.severity}.`),
            allowedPaths: [...new Set([...finding.files, ...m.allowedPaths])],
          },
          actor,
          undefined,
          { workflow: { ...workflow, finding } },
        );
      }
    }
  }

  /** The factory writes the update itself; the release notes go to the reviewer and the approver. */
  private async update(
    project: ProjectRecord,
    id: WorkflowId,
    asked: readonly PackageUpdate[],
    workflow: TaskWorkflow,
    actor: string,
    finding?: ScannerFinding,
  ): Promise<TaskRecord> {
    const def = WORKFLOWS[id];
    // Two updates at once would both rewrite the lockfile, and a failure would not say which one broke it.
    const open = (await this.deps.store.listTasks({ projectId: project.id })).find(
      (t) => t.workflow?.packages && !TERMINAL_STATES.has(t.state),
    );
    if (open)
      throw new FactoryError(
        'VALIDATION_FAILED',
        `one update at a time: ${open.key} (${open.title}) is still ${open.state}. Finish or cancel it first`,
      );
    const sha = await this.head(project);
    const npm = await readNpmProject(project.repositoryPath, sha);
    const { files, from, to } = await (this.deps.updatePackages ?? updatePackages)(npm, asked, {
      ...this.scanOptions(project),
      image: /(?:^|\/)node:/.test(project.sandbox.image) ? project.sandbox.image : NPM_IMAGE,
    });
    // The title, the record and the release notes are about what was installed.
    const packages = asked.map((p) => ({ name: p.name, to: to[p.name] ?? p.to }));
    const notes = await Promise.all(
      packages.map(async (p) => ({
        p,
        notes: await releaseNotes(p.name, from[p.name]!, p.to, this.deps.fetcher),
      })),
    );
    const missing = notes.filter((n) => !n.notes).map((n) => n.p.name);
    const list = packages.map((p) => `${p.name} ${from[p.name]} → ${p.to}`).join(', ');
    return this.deps.service.proposeGeneratedChange(
      project.id,
      {
        title: `${finding ? `Fix ${finding.id}: update` : 'Update'} ${list}`.slice(0, 200),
        objective: [
          `Update ${list}.`,
          finding ? `This removes ${finding.detail}.` : '',
          missing.length ? `No release notes were found for: ${missing.join(', ')}.` : '',
          def.instructions,
        ]
          .filter(Boolean)
          .join('\n'),
        kind: def.kind,
        criteria: def.criteria,
        files,
        // The lockfile was made from every manifest, also from those that did not change.
        from: { sha, inputs: ['package-lock.json', ...npm.manifests.map((m) => m.path)] },
      },
      actor,
      {
        workflow: { ...workflow, packages: packages.map((p) => ({ ...p, from: from[p.name]! })) },
        materials: toMaterials(
          notes.flatMap(({ p, notes: n }) =>
            n ? [{ title: `Release notes of ${p.name}`, content: n.text, origin: n.origin }] : [],
          ),
        ),
      },
    );
  }
}
