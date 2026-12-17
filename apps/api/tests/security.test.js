import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { one, pool } from '../src/lib/db.js';
import pino from 'pino';
import { redact } from '../src/lib/logger.js';
import { as, clearTokens, freshDb, servicesUp } from './helpers.js';

let ids, users, up;
beforeAll(async () => {
  ids = await freshDb();
  clearTokens();
  up = await servicesUp();
  users = Object.fromEntries(await Promise.all(['admin', 'dispatcher', 'driver', 'driver2', 'warehouse', 'customer', 'customer2'].map(async (u) => [u, await as(`${u}@routesphere.dev`)])));
  users.northwind = await as('admin@northwind.dev');
});
afterAll(() => pool.end());

describe('RBAC matrix (route level)', () => {
  test.each([
    ['customer', 'get', '/api/v1/fleet/vehicles', 403],
    ['customer', 'get', '/api/v1/drivers', 403],
    ['customer', 'get', '/api/v1/dispatch/board', 403],
    ['customer', 'get', '/api/v1/analytics/overview', 403],
    ['customer', 'post', '/api/v1/ai/chat', 403],
    ['driver', 'get', '/api/v1/admin/users', 403],
    ['driver', 'get', '/api/v1/drivers', 403],
    ['warehouse', 'post', '/api/v1/dispatch/assignments', 403],
    ['warehouse', 'get', '/api/v1/tracking/positions', 403],
    ['dispatcher', 'get', '/api/v1/admin/users', 403],
    ['dispatcher', 'post', '/api/v1/incidents/simulate', 403],
    ['dispatcher', 'get', '/api/v1/admin/flags', 403],
    ['admin', 'get', '/api/v1/admin/users', 200],
    ['dispatcher', 'get', '/api/v1/dispatch/board', 200],
    ['warehouse', 'get', '/api/v1/warehouses', 200],
  ])('%s %s %s -> %i', async (who, method, url, status) => {
    expect((await users[who][method](url).send({})).status).toBe(status);
  });
});

describe('tenant isolation', () => {
  test('another tenant cannot read, update or assign our records (404, existence not leaked)', async () => {
    const s = await one(`SELECT id FROM shipments WHERE tenant_id=$1 LIMIT 1`, [ids.t1]);
    expect((await users.northwind.get(`/api/v1/shipments/${s.id}`)).status).toBe(404);
    expect((await users.northwind.patch(`/api/v1/shipments/${s.id}/status`).send({ status: 'AT_WAREHOUSE' })).status).toBe(404);
    expect((await users.northwind.get(`/api/v1/fleet/vehicles/${ids.V.v1}`)).status).toBe(404);
    expect((await users.northwind.get(`/api/v1/drivers/${ids.D.d1}`)).status).toBe(404);
    expect((await users.northwind.get(`/api/v1/tracking/vehicles/${ids.V.v1}/history`)).status).toBe(404);
    const list = await users.northwind.get('/api/v1/shipments?pageSize=100');
    expect(list.body.data.every((x) => x.description.startsWith('Northwind'))).toBe(true);
  });
});

describe('location privacy', () => {
  test('raw GPS history requires tracking:history and is audit-logged', async () => {
    expect((await users.driver.get(`/api/v1/tracking/vehicles/${ids.V.v1}/history`)).status).toBe(403);
    expect((await users.customer.get(`/api/v1/tracking/vehicles/${ids.V.v1}/history`)).status).toBe(403);
    if (!up) return;
    expect((await users.dispatcher.get(`/api/v1/tracking/vehicles/${ids.V.v1}/history`)).status).toBe(200);
    expect(await one(`SELECT 1 AS ok FROM audit_logs WHERE action='tracking.history_access' AND entity_id=$1`, [ids.V.v1])).toEqual({ ok: 1 });
  });

  test('customers see a coarse position for their own in-transit shipment only', async () => {
    const mine = await one(`SELECT id FROM shipments WHERE assignment_id=$1 AND customer_id=$2`, [ids.A1, ids.U.customer]);
    const theirs = await one(`SELECT id FROM shipments WHERE assignment_id=$1 AND customer_id=$2`, [ids.A1, ids.U.customer2]);
    expect((await users.customer.get(`/api/v1/tracking/shipments/${theirs.id}`)).status).toBe(404);
    const r = await users.customer.get(`/api/v1/tracking/shipments/${mine.id}`);
    expect(r.status).toBe(200);
    if (!up) return expect(r.body.data.trackingUnavailable).toBe(true);
    const { lat, lng } = r.body.data.position;
    expect(Math.round(lat * 1000) / 1000).toBe(lat);
    expect(Math.round(lng * 1000) / 1000).toBe(lng);
    const precise = await users.dispatcher.get(`/api/v1/tracking/shipments/${mine.id}`);
    expect(precise.body.data.position.lat).toBeCloseTo(30.7334, 4);
  });

  test('customers and warehouse staff cannot list fleet positions; drivers only see their own vehicle', async () => {
    expect((await users.customer.get('/api/v1/tracking/positions')).status).toBe(403);
    if (!up) return;
    const r = await users.driver.get('/api/v1/tracking/positions');
    expect(r.body.data.map((p) => p.vehicle_id)).toEqual([ids.V.v1]);
    expect((await users.driver2.get('/api/v1/tracking/positions')).body.data).toEqual([]);
  });

  test('a driver cannot submit GPS without an active assignment', async () => {
    const r = await users.driver2.post('/api/v1/tracking/events').send({ events: [{ eventId: 'drv2-evt-0001', lat: 30.7, lng: 76.7, eventTime: new Date().toISOString() }] });
    expect(r.status).toBe(403);
  });

  test('licence numbers and phones are masked for non-admins', async () => {
    const d = (await users.dispatcher.get('/api/v1/drivers?pageSize=50')).body.data[0];
    expect(d.license_number).toMatch(/^\*+/);
    expect(d.phone).toMatch(/^\*+\d{4}$/);
    const a = (await users.admin.get('/api/v1/drivers?pageSize=50')).body.data[0];
    expect(a.license_number).not.toMatch(/^\*/);
  });
});

describe('error and log hygiene', () => {
  test('server errors never leak stack traces', async () => {
    const r = await users.dispatcher.get('/api/v1/shipments/not-a-uuid');
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).not.toMatch(/at .*\.js:\d+/);
  });

  test('logger redacts tokens, passwords and coordinates', () => {
    let out = '';
    const log = pino({ redact }, { write: (chunk) => { out += chunk; } });
    log.info({ req: { headers: { authorization: 'Bearer secret-token' } }, body: { password: 'hunter2', lat: 30.1, lng: 76.2 } }, 'probe');
    expect(out).toMatch(/REDACTED/);
    expect(out).not.toMatch(/secret-token|hunter2|30\.1|76\.2/);
  });

  test('malformed JSON body gives a clean 400', async () => {
    const r = await users.dispatcher.post('/api/v1/shipments').set('Content-Type', 'application/json').send('{"broken":');
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('MALFORMED_JSON');
  });
});
