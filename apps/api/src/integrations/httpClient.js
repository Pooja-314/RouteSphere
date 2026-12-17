import { AppError } from '../lib/errors.js';

/**
 * fetch with timeout and bounded exponential backoff. Only retries when the call is
 * safe to repeat: GET, or a POST that carries an Idempotency-Key.
 */
export async function callService(url, { method = 'GET', body, headers = {}, timeoutMs = 5000, retries = 2, name = 'dependency' } = {}) {
  const retryable = method === 'GET' || Boolean(headers['Idempotency-Key']);
  let lastErr;
  for (let attempt = 0; attempt <= (retryable ? retries : 0); attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, Math.min(2000, 200 * 2 ** attempt)));
    try {
      const res = await fetch(url, {
        method, headers: { 'content-type': 'application/json', ...headers },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status >= 500 || res.status === 429) { lastErr = new Error(`${name} returned ${res.status}`); continue; }
      if (!res.ok) throw new AppError(res.status === 404 ? 404 : 422, 'UPSTREAM_REJECTED', data?.detail?.message || data?.detail || `${name} rejected the request`, data?.detail);
      return data;
    } catch (e) {
      if (e instanceof AppError) throw e;
      lastErr = e;
    }
  }
  throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', `${name} is unavailable`, { reason: lastErr?.message });
}
