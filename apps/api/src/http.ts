import { timingSafeEqual } from 'node:crypto';
import {
  ArgumentsHost,
  Catch,
  HttpException,
  Logger,
  type CanActivate,
  type ExecutionContext,
  type ExceptionFilter,
} from '@nestjs/common';
import { ZodError } from 'zod';
import { FactoryError, MAX_REQUEST_BYTES, type ErrorCode } from '@factory/contracts';

const STATUS: Partial<Record<ErrorCode, number>> = {
  NOT_FOUND: 404,
  VALIDATION_FAILED: 400,
  INVALID_TRANSITION: 409,
  WORKSPACE_LOCKED: 409,
  MERGE_CONFLICT: 409,
  POLICY_VIOLATION: 403,
  PROVIDER_UNAVAILABLE: 503,
  PROVIDER_RATE_LIMITED: 429,
};

interface Res {
  status(code: number): Res;
  json(body: unknown): void;
}

/** Normalizes every error into `{ error: { code, message, details } }` without leaking internals. */
@Catch()
export class FactoryExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('api');
  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Res>();
    if (err instanceof ZodError)
      return res.status(400).json({
        error: {
          code: 'VALIDATION_FAILED',
          message: `invalid request: ${err.issues
            .slice(0, 3)
            .map((i) => `${i.path.join('.')} ${i.message}`.trim())
            .join('; ')}`,
          details: err.issues,
        },
      });
    if (err instanceof FactoryError) return res.status(STATUS[err.code] ?? 500).json({ error: err.toJSON() });
    if (err instanceof HttpException)
      return res.status(err.getStatus()).json({ error: { code: 'HTTP', message: err.message } });
    // Thrown by the body parser, before any controller.
    if ((err as { type?: unknown } | null)?.type === 'entity.too.large')
      return res.status(413).json({
        error: {
          code: 'VALIDATION_FAILED',
          message: `the request is too large (at most ${(MAX_REQUEST_BYTES / 1e6).toFixed(1)} MB)`,
        },
      });
    this.log.error(err instanceof Error ? err.stack : String(err));
    return res.status(500).json({ error: { code: 'INTERNAL', message: 'internal error' } });
  }
}

/** Optional bearer-token guard (FACTORY_API_TOKEN). The API binds to 127.0.0.1 by default. */
export class TokenGuard implements CanActivate {
  constructor(private readonly token: string | undefined) {}
  canActivate(ctx: ExecutionContext): boolean {
    if (!this.token) return true;
    const req = ctx
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | undefined>; path?: string; url?: string }>();
    if ((req.path ?? req.url ?? '').startsWith('/health')) return true;
    const got = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const a = Buffer.from(got);
    const b = Buffer.from(this.token);
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw new FactoryError('POLICY_VIOLATION', 'missing or invalid API token');
    return true;
  }
}

/** Who is acting (recorded in the audit trail). Real authentication arrives with RBAC (Milestone 10). */
export const actorOf = (headers: Record<string, string | string[] | undefined>) => {
  const v = headers['x-factory-actor'];
  const s = (Array.isArray(v) ? v[0] : v) ?? 'local-user';
  // The colon stays: `agent:codex` must not turn into a name that looks like a person's.
  return s.replace(/[^\w.@:-]/g, '').slice(0, 64) || 'local-user';
};
