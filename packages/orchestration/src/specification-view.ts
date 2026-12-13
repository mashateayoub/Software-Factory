import type { z } from 'zod';
import {
  ArchitectureDesignSchema,
  DesignReviewSchema,
  ProductSpecSchema,
  RequirementsAnalysisSchema,
  type ArchitectureDesign,
  type ProductSpec,
  type RequirementsAnalysis,
  type SpecificationStage,
} from '@factory/contracts';
import type { SpecificationRecord } from './store.js';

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
  return {
    product: spec.edit?.product ?? agents.product,
    design: spec.edit?.design ?? agents.design,
    answers: spec.edit?.answers ?? [],
    analysis: (checked && spec.check?.output) || agents.analysis,
    agents,
    designReview: DesignReviewSchema.safeParse(spec.stages['design-review']?.output).data ?? null,
  };
}
