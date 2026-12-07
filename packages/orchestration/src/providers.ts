import type { ProviderHealth, ProviderId } from '@factory/contracts';
import { FactoryError } from '@factory/contracts';
import { now, type AgentProvider } from '@factory/provider-sdk';

interface Breaker {
  consecutiveFailures: number;
  openUntil: number;
}

/** Holds provider adapters, caches health checks and applies a circuit breaker. */
export class ProviderRegistry {
  private readonly providers = new Map<ProviderId, AgentProvider>();
  private readonly healthCache = new Map<ProviderId, { at: number; health: ProviderHealth }>();
  private readonly breakers = new Map<ProviderId, Breaker>();

  constructor(
    providers: AgentProvider[],
    private readonly opts: { healthTtlMs?: number; breakerThreshold?: number; breakerOpenMs?: number } = {},
  ) {
    for (const p of providers) this.providers.set(p.id, p);
  }

  ids(): ProviderId[] {
    return [...this.providers.keys()];
  }

  get(id: ProviderId): AgentProvider {
    const p = this.providers.get(id);
    if (!p) throw new FactoryError('PROVIDER_UNAVAILABLE', `provider ${id} is not registered`);
    return p;
  }

  async health(id: ProviderId, force = false): Promise<ProviderHealth> {
    const breaker = this.breakers.get(id);
    if (breaker && breaker.openUntil > Date.now()) {
      return {
        provider: id,
        status: 'unavailable',
        installed: true,
        authenticated: null,
        authMethod: null,
        version: null,
        detail: `circuit open after ${breaker.consecutiveFailures} consecutive failures`,
        checkedAt: now(),
      };
    }
    const cached = this.healthCache.get(id);
    if (!force && cached && Date.now() - cached.at < (this.opts.healthTtlMs ?? 60_000)) return cached.health;
    let health: ProviderHealth;
    try {
      health = await this.get(id).healthCheck();
    } catch (e) {
      health = {
        provider: id,
        status: 'unavailable',
        installed: false,
        authenticated: null,
        authMethod: null,
        version: null,
        detail: `health check failed: ${(e as Error).message}`,
        checkedAt: now(),
      };
    }
    this.healthCache.set(id, { at: Date.now(), health });
    return health;
  }

  async healthAll(force = false): Promise<ProviderHealth[]> {
    return Promise.all(this.ids().map((id) => this.health(id, force)));
  }

  recordOutcome(id: ProviderId, ok: boolean): void {
    const b = this.breakers.get(id) ?? { consecutiveFailures: 0, openUntil: 0 };
    if (ok) {
      b.consecutiveFailures = 0;
      b.openUntil = 0;
    } else {
      b.consecutiveFailures += 1;
      if (b.consecutiveFailures >= (this.opts.breakerThreshold ?? 3))
        b.openUntil = Date.now() + (this.opts.breakerOpenMs ?? 600_000);
    }
    this.breakers.set(id, b);
  }
}
