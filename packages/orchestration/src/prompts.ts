import { FactoryError, type PromptRef, type PromptVersion } from '@factory/contracts';
import { PROMPT_TEMPLATES, assertTemplate, promptChecksum, renderPrompt } from '@factory/domain';
import type { FactoryStore } from './store.js';

const seeded = new WeakMap<FactoryStore, Promise<void>>();

/** Store the templates shipped with this code, once per process and store. */
export function ensurePrompts(store: FactoryStore): Promise<void> {
  let done = seeded.get(store);
  if (!done) {
    for (const t of PROMPT_TEMPLATES) assertTemplate(t);
    done = store.seedPrompts(PROMPT_TEMPLATES.map((t) => ({ ...t, checksum: promptChecksum(t.content) })));
    // A failed attempt (e.g. the database was down) is tried again by the next run.
    done.catch(() => seeded.delete(store));
    seeded.set(store, done);
  }
  return done;
}

/**
 * The template versions one run uses. They are fixed when the run starts and kept with it, so a run that
 * is resumed, or that is working while another version is activated, never mixes versions.
 */
export class RunPrompts {
  private constructor(private readonly versions: ReadonlyMap<string, PromptVersion>) {}

  static async forRun(store: FactoryStore, ownerId: string, runNumber: number): Promise<RunPrompts> {
    await ensurePrompts(store);
    const all = await store.listPromptVersions();
    const active = Object.fromEntries(
      all.filter((v) => v.status === 'active').map((v) => [v.template, v.version]),
    );
    // First write wins: a resumed run gets the versions it started with.
    const pinned = await store.pinPrompts(ownerId, runNumber, active);
    const versions = new Map<string, PromptVersion>();
    // `active` first, for a template that did not exist yet when the run started.
    for (const [template, version] of Object.entries({ ...active, ...pinned })) {
      const v = all.find((x) => x.template === template && x.version === version);
      if (v) versions.set(template, v);
    }
    return new RunPrompts(versions);
  }

  /** Collects the texts of one execution, and which versions they came from. */
  compose(): PromptComposer {
    return new PromptComposer(this.versions);
  }
}

export class PromptComposer {
  private readonly used = new Map<string, PromptRef>();
  constructor(private readonly versions: ReadonlyMap<string, PromptVersion>) {}

  render(template: string, values?: Record<string, string>): string {
    const v = this.versions.get(template);
    if (!v) throw new FactoryError('VALIDATION_FAILED', `prompt template ${template} has no active version`);
    const text = renderPrompt(v, values);
    this.used.set(template, { template, version: v.version, checksum: v.checksum });
    return text;
  }

  /** Text that is fixed in the code (factory policy): recorded by checksum, never replaceable. */
  fixed(name: string, text: string): string {
    this.used.set(name, { template: name, version: null, checksum: promptChecksum(text) });
    return text;
  }

  refs(): PromptRef[] {
    return [...this.used.values()];
  }
}
