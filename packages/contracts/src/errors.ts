export const ERROR_CODES = [
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_AUTH_FAILED',
  'PROVIDER_RATE_LIMITED',
  'PROVIDER_INVALID_OUTPUT',
  'PROVIDER_PROCESS_FAILED',
  'EXECUTION_TIMEOUT',
  'EXECUTION_CANCELLED',
  /** The provider process was stopped by a signal the factory did not send (e.g. a host shutdown). */
  'EXECUTION_INTERRUPTED',
  'BUDGET_EXHAUSTED',
  'POLICY_VIOLATION',
  'INVALID_TRANSITION',
  'WORKSPACE_LOCKED',
  'WORKSPACE_ERROR',
  'GATE_FAILED',
  /** A required quality gate could not run (e.g. a scanner without network): retried, never passed. */
  'GATE_UNAVAILABLE',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'MERGE_CONFLICT',
  'INTERNAL',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

const RETRYABLE: ReadonlySet<ErrorCode> = new Set([
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_RATE_LIMITED',
  'PROVIDER_PROCESS_FAILED',
  'EXECUTION_TIMEOUT',
  'EXECUTION_INTERRUPTED',
  'GATE_UNAVAILABLE',
]);

export class FactoryError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'FactoryError';
    this.retryable = RETRYABLE.has(code);
  }

  toJSON() {
    return { code: this.code, message: this.message, retryable: this.retryable, details: this.details };
  }
}

export function toFactoryError(err: unknown, fallback: ErrorCode = 'INTERNAL'): FactoryError {
  if (err instanceof FactoryError) return err;
  const message = err instanceof Error ? err.message : String(err);
  return new FactoryError(fallback, message);
}
