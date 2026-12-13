import { readFileSync } from 'node:fs';

declare const __FACTORY_VERSION__: string | undefined;
/** Set when the command is bundled; read from the repository when it runs from source. */
export const CLI_VERSION =
  typeof __FACTORY_VERSION__ === 'string'
    ? __FACTORY_VERSION__
    : (
        JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as {
          version: string;
        }
      ).version;

/** Exit codes: stable contract for scripts and CI. */
export const EXIT = {
  OK: 0,
  ERROR: 1,
  VALIDATION: 2,
  NOT_FOUND: 3,
  TASK_NOT_SUCCESSFUL: 4,
  UNREACHABLE: 5,
  CONFLICT: 6,
} as const;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
  get exitCode(): number {
    if (this.status === 0) return EXIT.UNREACHABLE;
    if (this.status === 404) return EXIT.NOT_FOUND;
    if (this.status === 400) return EXIT.VALIDATION;
    if (this.status === 409) return EXIT.CONFLICT;
    return EXIT.ERROR;
  }
}

/** Thin HTTP client: the CLI holds no orchestration logic, it only calls the control plane. */
export class FactoryClient {
  constructor(
    readonly baseUrl: string,
    private readonly token?: string,
    private readonly actor?: string,
    private readonly warn: (message: string) => void = (m) => console.error(m),
  ) {}

  private warned = false;
  /** Commands can be missing or mean something else in another version. */
  private checkVersion(api: string | null) {
    if (this.warned || !api || api === CLI_VERSION) return;
    this.warned = true;
    this.warn(`warning: this factory command is version ${CLI_VERSION}, but the API is version ${api}`);
  }

  private headers(): Record<string, string> {
    return {
      'content-type': 'application/json',
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      ...(this.actor ? { 'x-factory-actor': this.actor } : {}),
    };
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(new URL(path, this.baseUrl), {
        method,
        headers: this.headers(),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      throw new ApiError(
        0,
        'UNREACHABLE',
        `cannot reach factory API at ${this.baseUrl} (${(e as Error).message}). Start it with: npm run api`,
      );
    }
    this.checkVersion(res.headers.get('x-factory-version'));
    const text = await res.text();
    const data = text ? (JSON.parse(text) as unknown) : null;
    if (!res.ok) {
      const err = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
      throw new ApiError(res.status, err?.code ?? 'HTTP', err?.message ?? res.statusText, err?.details);
    }
    return data as T;
  }

  get<T>(path: string) {
    return this.request<T>('GET', path);
  }
  post<T>(path: string, body: unknown = {}) {
    return this.request<T>('POST', path, body);
  }
  put<T>(path: string, body: unknown) {
    return this.request<T>('PUT', path, body);
  }
  patch<T>(path: string, body: unknown) {
    return this.request<T>('PATCH', path, body);
  }
  delete<T>(path: string) {
    return this.request<T>('DELETE', path);
  }

  /** Follow the SSE stream, invoking `onEvent` for each event until `signal` aborts. */
  async follow(
    path: string,
    onEvent: (e: Record<string, unknown>) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const res = await fetch(new URL(path, this.baseUrl), {
      headers: { ...this.headers(), accept: 'text/event-stream' },
      ...(signal ? { signal } : {}),
    });
    if (!res.ok || !res.body) throw new ApiError(res.status, 'HTTP', `stream failed: ${res.statusText}`);
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += decoder.decode(chunk, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const data = frame
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('\n');
        if (data) onEvent(JSON.parse(data) as Record<string, unknown>);
      }
    }
  }
}
