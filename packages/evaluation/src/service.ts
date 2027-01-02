import { mkdir } from 'node:fs/promises';
import { FactoryError, type CaseSplit } from '@factory/contracts';
import { listDatasets, loadDataset, type Dataset } from './dataset.js';
import { validateCase } from './validate.js';

export interface EvaluationDeps {
  /** Folder with `<name>/<version>/`. */
  datasetsDir: string;
  /** Datasets made from past tasks (`replay-…`), kept outside the factory's repository. */
  replayDir?: string;
  /** Where cases are laid out while their checks run. Docker must be able to mount it. */
  scratchDir: string;
  docker?: string;
}

const count = <K extends string>(values: readonly K[]) => {
  const out: Partial<Record<K, number>> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
};
const summary = (d: Dataset) => ({
  name: d.name,
  version: d.version,
  /** Null while the version is a draft: it can still change, so results on it cannot be compared. */
  checksum: d.manifest?.checksum ?? null,
  cases: d.cases.length,
  splits: count<CaseSplit>(d.cases.map((c) => c.definition.split)),
  categories: count(d.cases.map((c) => c.definition.category)),
});

/** Benchmark datasets, read from disk (ADR 0029). */
export class EvaluationService {
  constructor(private readonly deps: EvaluationDeps) {}

  /** Every dataset version. One that cannot be loaded is listed with the reason. */
  async datasets() {
    const out = [];
    for (const { name, version } of [
      ...(await listDatasets(this.deps.datasetsDir)),
      ...(this.deps.replayDir ? await listDatasets(this.deps.replayDir) : []),
    ])
      try {
        out.push({ ...summary(await this.load(name, version)), problem: null });
      } catch (e) {
        if (!(e instanceof FactoryError)) throw e;
        out.push({ name, version, checksum: null, cases: 0, splits: {}, categories: {}, problem: e.message });
      }
    return out;
  }

  /** One version with its cases. What hidden checks and solutions contain is never returned. */
  async dataset(name: string, version: string) {
    const d = await this.load(name, version);
    return {
      ...summary(d),
      items: d.cases.map(({ definition: c, parts }) => ({
        id: c.id,
        title: c.title,
        category: c.category,
        split: c.split,
        outcome: c.expected.outcome,
        origin: c.origin,
        limits: c.limits,
        alternative: parts.has('alternative'),
      })),
    };
  }

  /** Do the hidden checks fail before the work and pass after it? Runs them in containers. */
  async validate(name: string, version: string, caseId: string) {
    const c = (await this.load(name, version)).cases.find((x) => x.definition.id === caseId);
    if (!c) throw new FactoryError('NOT_FOUND', `case ${caseId} in ${name}@${version}`);
    await mkdir(this.deps.scratchDir, { recursive: true });
    const problems = await validateCase(c, {
      scratchRoot: this.deps.scratchDir,
      ...(this.deps.docker ? { docker: this.deps.docker } : {}),
    });
    return { id: caseId, valid: problems.length === 0, problems };
  }

  private load(name: string, version: string) {
    const root = name.startsWith('replay-') && this.deps.replayDir;
    return loadDataset(root || this.deps.datasetsDir, name, version);
  }
}
