import type { ProviderHealth, ProviderId, RiskLevel } from '@factory/contracts';

export interface RoutingDecision {
  implementer: ProviderId;
  reviewer: ProviderId;
  crossProvider: boolean;
  policy: 'fixed' | 'capability' | 'fallback';
  reasons: string[];
}

export interface RoutingInput {
  requestedImplementer: ProviderId | null;
  requestedReviewer: ProviderId | null;
  risk: RiskLevel;
  health: ProviderHealth[];
  /** Implementer preference order when nothing is requested. */
  preference: ProviderId[];
  /** Reviewer preference order (default: `preference`). The reviewer still differs from the implementer when possible. */
  reviewerPreference?: ProviderId[];
}

/**
 * Review candidates: the reviewer order first, then every other provider from the implementer
 * order. A reviewer list names who is preferred, never who is excluded: a provider left out of it
 * is still used before a review on the implementer's own provider, or a block.
 */
export function reviewerOrder(preference: readonly ProviderId[], reviewerPreference?: readonly ProviderId[]) {
  return [...new Set([...(reviewerPreference ?? []), ...preference])];
}

/**
 * Explainable provider routing. Fixed choices are honoured only when healthy; otherwise the
 * first healthy provider in preference order is used. The reviewer is the first healthy provider in
 * the reviewer order that differs from the implementer, and must differ when possible (required for
 * high/critical risk).
 */
export function routeTask(input: RoutingInput): RoutingDecision | { blocked: true; reasons: string[] } {
  const healthy = new Set(input.health.filter((h) => h.status === 'healthy').map((h) => h.provider));
  const reasons: string[] = [`healthy providers: ${[...healthy].join(', ') || 'none'}`];
  const order = input.preference.filter((p) => healthy.has(p));
  const reviewOrder = reviewerOrder(input.preference, input.reviewerPreference).filter((p) => healthy.has(p));
  let policy: RoutingDecision['policy'] = 'capability';

  let implementer: ProviderId | undefined;
  if (input.requestedImplementer) {
    if (healthy.has(input.requestedImplementer)) {
      implementer = input.requestedImplementer;
      policy = 'fixed';
      reasons.push(`implementer fixed by task: ${implementer}`);
    } else reasons.push(`requested implementer ${input.requestedImplementer} is not healthy`);
  }
  if (!implementer) {
    implementer = order[0];
    if (!implementer) return { blocked: true, reasons: [...reasons, 'no healthy provider available'] };
    if (input.requestedImplementer) policy = 'fallback';
    reasons.push(`implementer by preference order: ${implementer}`);
  }

  let reviewer: ProviderId | undefined;
  if (input.requestedReviewer && healthy.has(input.requestedReviewer)) {
    reviewer = input.requestedReviewer;
    reasons.push(`reviewer fixed by task: ${reviewer}`);
  } else {
    reviewer = reviewOrder.find((p) => p !== implementer);
    if (reviewer) reasons.push(`reviewer by preference order, different from implementer: ${reviewer}`);
  }
  const highRisk = input.risk === 'high' || input.risk === 'critical';
  // An explicit choice never weakens independence for high-risk work: replace a same-provider
  // reviewer with an independent one, or block when there is none.
  if (reviewer && reviewer === implementer && highRisk) {
    const independent = reviewOrder.find((p) => p !== implementer);
    if (independent) {
      reasons.push(
        `risk ${input.risk} requires an independent reviewer: ${independent} instead of the requested ${reviewer}`,
      );
      reviewer = independent;
    } else
      return {
        blocked: true,
        reasons: [
          ...reasons,
          `risk ${input.risk} requires an independent provider for review; none available`,
        ],
      };
  }
  if (!reviewer) {
    if (highRisk)
      return {
        blocked: true,
        reasons: [
          ...reasons,
          `risk ${input.risk} requires an independent provider for review; none available`,
        ],
      };
    reviewer = implementer;
    reasons.push(
      'no second provider available: separate review execution on the same provider (risk allows it)',
    );
  }
  return { implementer, reviewer, crossProvider: implementer !== reviewer, policy, reasons };
}
