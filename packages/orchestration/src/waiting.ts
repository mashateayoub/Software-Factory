import { FactoryError, type AgentExecutionResult, type ProviderId, type Waiting } from '@factory/contracts';

const MINUTE = 60_000;
/** Without a reset time: 1, 2, 4 … 60 minutes apart, about nine hours in all. */
const BLIND_TRIES = 14;

/**
 * What to wait for after a provider refused work because of its usage limit, or null when the failure is
 * something else, or when the provider never said how long and kept refusing. The factory only waits: it
 * never moves the work to another account or provider.
 */
export function nextWait(
  provider: ProviderId,
  result: AgentExecutionResult,
  previous: Waiting | null,
  now = Date.now(),
): Waiting | null {
  if (result.status !== 'failed' || result.error?.code !== 'PROVIDER_RATE_LIMITED') return null;
  const reason = result.error.message;
  const reset = Date.parse(result.error.retryAt ?? '');
  // The CLIs give minutes, not seconds: try a little after.
  if (reset > now + MINUTE)
    return { provider, until: new Date(reset + MINUTE / 2).toISOString(), reason, blind: 0 };
  const blind = (previous?.provider === provider ? previous.blind : 0) + 1;
  if (blind > BLIND_TRIES) return null;
  const delay = Math.min(2 ** (blind - 1), 60) * MINUTE;
  return { provider, until: new Date(now + delay).toISOString(), reason, blind };
}

export const isWaiting = (w: Waiting | null): w is Waiting => !!w && Date.parse(w.until) > Date.now();

/** Leaves the work where it is; its job comes back at `until` and continues from the last checkpoint. */
export const waitingError = (key: string, w: Waiting) =>
  new FactoryError(
    'PROVIDER_RATE_LIMITED',
    `${key} waits for the usage limit of ${w.provider} until ${w.until}: ${w.reason}`,
    { deferred: true, until: w.until },
  );
