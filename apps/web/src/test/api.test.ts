import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('api client', () => {
  beforeEach(() => useAuth.setState({ accessToken: 'old', user: null, ready: true }));
  afterEach(() => vi.restoreAllMocks());

  it('refreshes once on 401 and retries with the new token', async () => {
    const calls: { url: string; auth?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, auth: (init.headers as Record<string, string>)?.Authorization });
      if (url === '/api/v1/auth/refresh') return json(200, { accessToken: 'new', user: { id: 'u', permissions: [] } });
      return (init.headers as Record<string, string>).Authorization === 'Bearer new' ? json(200, { ok: true }) : json(401, { error: { code: 'UNAUTHORIZED', message: 'expired' } });
    }));
    await expect(api('/shipments')).resolves.toEqual({ ok: true });
    expect(calls.map((c) => c.url)).toEqual(['/api/v1/shipments', '/api/v1/auth/refresh', '/api/v1/shipments']);
    expect(useAuth.getState().accessToken).toBe('new');
  });

  it('clears the session when refresh fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: { code: 'UNAUTHORIZED', message: 'no' } })));
    await expect(api('/shipments')).rejects.toBeInstanceOf(ApiError);
    expect(useAuth.getState().accessToken).toBeNull();
  });

  it('surfaces server error code, message and request id', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(409, { error: { code: 'CAPACITY_EXCEEDED', message: 'Load too heavy', requestId: 'req-1' } })));
    await expect(api('/dispatch/assignments', { method: 'POST', body: {}, idempotencyKey: 'k-12345678' })).rejects.toMatchObject({ status: 409, code: 'CAPACITY_EXCEEDED', requestId: 'req-1' });
    const init = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0][1];
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('k-12345678');
  });
});
