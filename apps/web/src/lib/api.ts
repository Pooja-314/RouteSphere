'use client';
import { useAuth, type User } from './auth';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown, public requestId?: string) {
    super(message);
  }
}

let refreshing: Promise<boolean> | null = null;

/** Exchange the httpOnly refresh cookie for a new access token (single-flight). */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const r = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'routesphere' } });
      if (!r.ok) { useAuth.getState().clear(); return false; }
      const body = (await r.json()) as { accessToken: string; user: User };
      useAuth.getState().setSession(body.accessToken, body.user);
      return true;
    } catch {
      useAuth.getState().clear();
      return false;
    }
  })().finally(() => { refreshing = null; });
  return refreshing;
}

type Opts = Omit<RequestInit, 'body'> & { body?: unknown; idempotencyKey?: string; retry?: boolean };

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  const { body, idempotencyKey, retry = true, headers, ...rest } = opts;
  const token = useAuth.getState().accessToken;
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(`/api/v1${path}`, {
    ...rest,
    credentials: 'same-origin',
    headers: {
      ...(isForm || body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  });
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refreshSession()) return api<T>(path, { ...opts, retry: false });
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'HTTP_ERROR', e.message ?? `Request failed (${res.status})`, e.details, e.requestId);
  }
  return data as T;
}

export const newIdempotencyKey = (prefix = 'web') => `${prefix}-${crypto.randomUUID()}`;

export interface Page<T> { data: T[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }

/** Read a Server-Sent Events response from a POST, calling onEvent per event. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- SSE payloads are event-specific JSON
export async function streamSse(path: string, body: unknown, onEvent: (event: string, data: Record<string, any>) => void, signal: AbortSignal) {
  const doFetch = () => fetch(`/api/v1${path}`, {
    method: 'POST', signal, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${useAuth.getState().accessToken}` },
    body: JSON.stringify(body),
  });
  let res = await doFetch();
  if (res.status === 401 && (await refreshSession())) res = await doFetch();
  if (!res.ok || !res.body) {
    const d = await res.json().catch(() => ({}));
    throw new ApiError(res.status, d?.error?.code ?? 'HTTP_ERROR', d?.error?.message ?? 'Request failed');
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = chunk.match(/^event: (.*)$/m)?.[1] ?? 'message';
      const data = chunk.match(/^data: (.*)$/m)?.[1];
      if (data) onEvent(ev, JSON.parse(data));
    }
  }
}
