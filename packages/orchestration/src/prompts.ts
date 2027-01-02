import { randomUUID } from 'node:crypto';
import {
  FactoryError,
  RULE_SCHEMAS,
  type PromptRef,
  type PromptVersion,
  type Promotion,
  type Rule,
  type RuleName,
} from '@factory/contracts';
import {
  PROMPT_TEMPLATES,
  REPOSITORY_AUTHOR,
  SHIPPED_CHECKSUMS,
  assertTemplate,
  promptChecksum,
  protectedViolation,
  renderPrompt,
} from '@factory/domain';
import { makeEvent } from './events.js';
import type { FactoryStore } from './store.js';

/** What belongs to the factory itself, not to a project, is audited under this id. */
export const FACTORY_SCOPE = '00000000-0000-0000-0000-000000000001';

/**
 * Why a stored version may not be used, or null (#28). This is asked when a run loads it, so a version
 * written into the database by hand is refused like any other.
 */
function untrusted(v: PromptVersion, promotions: readonly Promotion[]): string | null {
  const shipped = PROMPT_TEMPLATES.find((t) => t.id === v.template);
  // A template this code does not have is never asked for.
  if (!shipped) return null;
  if (promptChecksum(v.content) !== v.checksum) return 'its text does not match its checksum';
  if (v.author === REPOSITORY_AUTHOR) {
    // An old shipped text stays good for the runs that started with it; the active one is the code's own.
    const known =
      v.status === 'active'
        ? v.checksum === promptChecksum(shipped.content)
        : SHIPPED_CHECKSUMS[v.template]?.includes(v.checksum);
    return known ? null : 'it claims to be shipped with the code and is not';
  }
  const promoted = promotions.some(
    (p) => p.template === v.template && p.version === v.version && p.checksum === v.checksum,
  );
  if (!promoted) return 'no promotion covers it';
  return protectedViolation(v.template, v.content);
}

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

/** The newest earlier version that was in use and is still good; the code's own text otherwise. */
function previousValid(
  bad: PromptVersion,
  all: readonly PromptVersion[],
  promotions: readonly Promotion[],
): PromptVersion {
  const earlier = all
    .filter((v) => v.template === bad.template && v.version !== bad.version && v.status !== 'candidate')
    .sort((a, b) => b.version - a.version)
    .find((v) => !untrusted(v, promotions));
  if (earlier) return earlier;
  const shipped = PROMPT_TEMPLATES.find((t) => t.id === bad.template)!;
  return {
    template: shipped.id,
    version: 0,
    description: shipped.description,
    variables: [...shipped.variables],
    content: shipped.content,
    checksum: promptChecksum(shipped.content),
    author: REPOSITORY_AUTHOR,
    status: 'retired',
    createdAt: new Date(0).toISOString(),
  };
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
    const promotions = await store.listPromotions();
    const versions = new Map<string, PromptVersion>();
    // `active` first, for a template that did not exist yet when the run started.
    for (const [template, version] of Object.entries({ ...active, ...pinned })) {
      const v = all.find((x) => x.template === template && x.version === version);
      if (!v) continue;
      const why = untrusted(v, promotions);
      if (!why) {
        versions.set(template, v);
        continue;
      }
      const instead = previousValid(v, all, promotions);
      versions.set(template, instead);
      await store.appendAudit(
        makeEvent(
          'improvement.tampered',
          { projectId: FACTORY_SCOPE, correlationId: randomUUID() },
          'factory',
          {
            template,
            version,
            reason: why,
            used: instead.version,
            ownerId,
          },
        ),
      );
      console.error(`prompt ${template} v${version} was not used: ${why}`);
    }
    return new RunPrompts(versions);
  }

  /** A rule the orchestrator follows, and the version of it that applies to this run. */
  rule<N extends RuleName>(name: N): { value: Rule<N>; ref: PromptRef } {
    const v = this.versions.get(name);
    if (!v) throw new FactoryError('VALIDATION_FAILED', `rule ${name} has no active version`);
    return {
      value: RULE_SCHEMAS[name].parse(JSON.parse(renderPrompt(v))) as Rule<N>,
      ref: { template: name, version: v.version, checksum: v.checksum },
    };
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
