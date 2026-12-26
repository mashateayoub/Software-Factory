import type { z } from 'zod';
import {
  ArchitectureDesignSchema,
  DesignReviewSchema,
  ProductSpecSchema,
  RequirementsAnalysisSchema,
  type ArchitectureDesign,
  type OwnerDecision,
  type ProductSpec,
  type RequirementsAnalysis,
  type SpecificationStage,
} from '@factory/contracts';
import {
  addDecisions,
  answerDecisions,
  changedRequirements,
  decisionCoverage,
  noteDecisions,
} from '@factory/domain';
import type { SpecificationRecord } from './store.js';

/**
 * What people settled about a specification. Records from before decisions were stored still have their
 * constraints, the note of the last rerun and the answers of the last edit.
 */
export function decisionsOf(spec: SpecificationRecord): OwnerDecision[] {
  if (spec.decisions.length) return spec.decisions;
  const { createdBy: by, createdAt: at, runNumber: run, outcome, edit } = spec;
  const constraints = (spec.intake?.constraints ?? []).map((text) => ({ kind: 'constraint' as const, text }));
  const note = typeof outcome.feedback === 'string' ? noteDecisions(outcome.feedback) : [];
  const given = addDecisions(addDecisions([], constraints, { by, at, run: 1 }), note, { by, at, run });
  return edit ? answerDecisions(given, edit.answers, { by: edit.editedBy, at: edit.editedAt, run }) : given;
}

/** The approved-in-principle outputs of a completed run (latest revision of each). */
export function specificationOutputs(spec: SpecificationRecord): {
  product: ProductSpec | null;
  analysis: RequirementsAnalysis | null;
  design: ArchitectureDesign | null;
} {
  const pick = <T>(schema: z.ZodType<T>, ...stages: SpecificationStage[]): T | null => {
    for (const s of stages) {
      const out = spec.stages[s]?.output;
      if (out !== undefined) {
        const parsed = schema.safeParse(out);
        if (parsed.success) return parsed.data;
      }
    }
    return null;
  };
  return {
    product: pick(ProductSpecSchema, 'revision', 'product'),
    analysis: pick(RequirementsAnalysisSchema, 're-analysis', 'analysis'),
    design: pick(
      ArchitectureDesignSchema,
      // A revision that failed validation is kept as a record, not used.
      ...(spec.outcome.designRevisionUsed === false ? [] : (['design-revision'] as const)),
      'architecture-repair',
      'architecture',
    ),
  };
}

/** What a person would approve now: the edited version if there is one, else the agents' version. */
export function currentSpecification(spec: SpecificationRecord) {
  const agents = specificationOutputs(spec);
  const checked = spec.check?.status === 'done' && spec.check.revision === spec.revision;
  const product = spec.edit?.product ?? agents.product;
  const analysis = (checked && spec.check?.output) || agents.analysis;
  const stage = spec.stages['re-analysis'] ?? spec.stages.analysis;
  // An analysis from before decisions were numbered says nothing about them.
  const mapped = (checked ? spec.check?.output : (stage?.output as Partial<RequirementsAnalysis> | undefined))
    ?.decisions;
  return {
    product,
    design: spec.edit?.design ?? agents.design,
    answers: spec.edit?.answers ?? [],
    analysis,
    decisions: decisionCoverage(
      decisionsOf(spec),
      product,
      mapped
        ? {
            decisions: mapped,
            at: checked ? null : (stage?.completedAt ?? null),
            changed: checked ? [] : changedRequirements(agents.product, product),
          }
        : null,
    ),
    agents,
    designReview: DesignReviewSchema.safeParse(spec.stages['design-review']?.output).data ?? null,
  };
}
