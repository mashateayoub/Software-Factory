// Same-origin API client. The optional bearer token lives in sessionStorage (cleared with the tab);
// the operator name is sent as x-factory-actor and recorded in the audit trail.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
  get needsToken() {
    return this.status === 401 || (this.status === 403 && /token/i.test(this.message));
  }
}

const TOKEN_KEY = 'factory.token';
const ACTOR_KEY = 'factory.actor';

export const session = {
  token: () => sessionStorage.getItem(TOKEN_KEY) ?? '',
  setToken: (t: string) => sessionStorage.setItem(TOKEN_KEY, t),
  actor: () => localStorage.getItem(ACTOR_KEY) ?? 'dashboard',
  setActor: (a: string) =>
    localStorage.setItem(ACTOR_KEY, a.replace(/[^\w.@-]/g, '').slice(0, 64) || 'dashboard'),
};

export function headers(json = false): Record<string, string> {
  const h: Record<string, string> = { 'x-factory-actor': session.actor() };
  const token = session.token();
  if (token) h.authorization = `Bearer ${token}`;
  if (json) h['content-type'] = 'application/json';
  return h;
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: headers(body !== undefined),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'HTTP', err?.message ?? res.statusText);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
};
