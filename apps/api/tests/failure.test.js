import { afterAll, describe, expect, jest, test } from '@jest/globals';

// Deterministic fake provider: returns one real and one invented citation.
jest.unstable_mockModule('../src/ai/providers.js', () => ({
  generate: async ({ context }) => ({ answer: 'Two shipments are late.', citations: [context[0]?.id, 'shipment:RSFAKE999'].filter(Boolean), confidence: 'high', suggestions: [], provider: 'stub', model: 'stub', usage: { input: 1, output: 1 }, fallback: false }),
  outputSchema: {},
}));

const { pool } = await import('../src/lib/db.js');
const { freshDb, as, clearTokens, api } = await import('./helpers.js');
await freshDb();
clearTokens();
afterAll(() => pool.end());

describe('AI output validation', () => {
  test('citations that do not match an authorised context item are dropped and counted', async () => {
    const d = (await (await as('dispatcher@routesphere.dev')).post('/api/v1/ai/chat').send({ question: 'Which shipments are delayed?' })).body.data;
    expect(d.citations).not.toContain('shipment:RSFAKE999');
    expect(d.invalidCitations).toBe(1);
    expect(d.citations.length).toBe(1);
  });
});

describe('database failure', () => {
  test('readiness reports not_ready and requests fail safely without leaking internals', async () => {
    const t = await as('dispatcher@routesphere.dev');
    const spy = jest.spyOn(pool, 'query').mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432 password=secret'), { code: 'ECONNREFUSED' }));
    const ready = await api().get('/ready')
    expect(ready.status).toBe(503);
    expect(ready.body.checks.database).toBe('down');
    const r = await t.get('/api/v1/analytics/overview')
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect(r.body.error).toMatchObject({ code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' });
    expect(JSON.stringify(r.body)).not.toMatch(/ECONNREFUSED|password|10\.0\.0\.5/);
    expect((await api().get('/health')).status).toBe(200); // liveness independent of DB
  });
});
