import {
  FactoryError,
  type AgentExecutionEvent,
  type AgentExecutionRequest,
  type AgentExecutionResult,
  type ProviderCapabilities,
  type ProviderHealth,
  type ProviderId,
} from '@factory/contracts';

/** Provider-independent execution contract (master prompt §7). */
export interface AgentProvider {
  readonly id: ProviderId;
  getCapabilities(): Promise<ProviderCapabilities>;
  execute(request: AgentExecutionRequest): AsyncIterable<AgentExecutionEvent>;
  cancel(executionId: string): Promise<void>;
  healthCheck(): Promise<ProviderHealth>;
}

export const now = () => new Date().toISOString();

/** Drain an execution stream, forwarding events, and return the terminal result. */
export async function runToCompletion(
  provider: AgentProvider,
  request: AgentExecutionRequest,
  onEvent: (e: AgentExecutionEvent) => void | Promise<void> = () => {},
): Promise<AgentExecutionResult> {
  let result: AgentExecutionResult | undefined;
  for await (const event of provider.execute(request)) {
    await onEvent(event);
    if (event.type === 'completed') result = event.result;
  }
  if (!result) {
    throw new FactoryError('PROVIDER_INVALID_OUTPUT', `${provider.id} ended without a completion event`, {
      executionId: request.executionId,
    });
  }
  return result;
}

/** Tracks AbortControllers so `cancel(executionId)` works across adapters. */
/**
 * Cancellation by execution id. A cancel that arrives before the execution registers (e.g. while the
 * adapter is still probing the CLI) is remembered, and the execution starts already aborted.
 */
export class CancellationRegistry {
  private readonly controllers = new Map<string, AbortController>();
  private readonly early = new Set<string>();
  register(executionId: string): AbortController {
    const c = new AbortController();
    this.controllers.set(executionId, c);
    if (this.early.delete(executionId)) c.abort(this.error(executionId));
    return c;
  }
  release(executionId: string): void {
    this.controllers.delete(executionId);
    this.early.delete(executionId);
  }
  cancel(executionId: string): boolean {
    const c = this.controllers.get(executionId);
    if (!c) {
      this.early.add(executionId);
      return false;
    }
    c.abort(this.error(executionId));
    return true;
  }
  private error(executionId: string) {
    return new FactoryError('EXECUTION_CANCELLED', `Execution ${executionId} cancelled`);
  }
}
