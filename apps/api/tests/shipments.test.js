import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { many, pool } from '../src/lib/db.js';
import { as, clearTokens, freshDb, futureIso } from './helpers.js';

let ids, dispatcher, customer, customer2, driver, warehouse;
beforeAll(async () => {
  ids = await freshDb();
  clearTokens();
  [dispatcher, customer, customer2, driver, warehouse] = await Promise.all(['dispatcher', 'customer', 'customer2', 'driver', 'warehouse'].map((u) => as(`${u}@routesphere.dev`)));
});
afterAll(() => pool.end());

const body = (over = {}) => ({
  description: 'Two cartons of spare parts', weightKg: 25, priority: 'HIGH', promisedBy: futureIso(),
  stops: [{ type: 'PICKUP', address: 'Industrial Area, Chandigarh' }, { type: 'DELIVERY', address: 'Sector 22 Market', lat: 30.7334, lng: 76.7797 }], ...over,
});

describe('shipment creation', () => {
  test('dispatcher creates a multi-stop shipment for a customer; history and outbox are written', async () => {
    const r = await dispatcher.post('/api/v1/shipments').send(body({ customerId: ids.U.customer }));
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'CREATED', priority: 'HIGH', customer_id: ids.U.customer });
    expect(r.body.data.tracking_number).toMatch(/^RS/);
    const detail = await dispatcher.get(`/api/v1/shipments/${r.body.data.id}`);
    expect(detail.body.data.stops).toHaveLength(2);
    expect(detail.body.data.stops[0]).toMatchObject({ stop_type: 'PICKUP', sequence: 1 }); // geocoded by the mock geocoder
    expect(detail.body.data.history[0].to_status).toBe('CREATED');
    const outbox = await many(`SELECT event_type FROM outbox_events WHERE aggregate_id=$1`, [r.body.data.id]);
    expect(outbox.map((o) => o.event_type)).toEqual(['shipment.created']);
  });

  test('customer creates a shipment for themselves without passing customerId', async () => {
    const r = await customer.post('/api/v1/shipments').send(body());
    expect(r.status).toBe(201);
    expect(r.body.data.customer_id).toBe(ids.U.customer);
  });

  test('customer cannot create a shipment for another customer', async () => {
    const r = await customer.post('/api/v1/shipments').send(body({ customerId: ids.U.customer2 }));
    expect(r.status).toBe(403);
  });

  test.each([
    ['no delivery stop', { stops: [{ type: 'PICKUP', address: 'Sector 17' }] }],
    ['pickup after delivery', { stops: [{ type: 'DELIVERY', address: 'Sector 17' }, { type: 'PICKUP', address: 'Sector 22' }] }],
    ['promisedBy in the past', { promisedBy: '2020-01-01T00:00:00Z' }],
    ['negative weight', { weightKg: -1 }],
    ['latitude out of range', { stops: [{ type: 'DELIVERY', address: 'Sector 17', lat: 95, lng: 76 }] }],
    ['lat without lng', { stops: [{ type: 'DELIVERY', address: 'Sector 17', lat: 30.7 }] }],
    ['window end before start', { stops: [{ type: 'DELIVERY', address: 'Sector 17', windowStart: futureIso(5), windowEnd: futureIso(2) }] }],
    ['unknown priority', { priority: 'ASAP' }],
  ])('rejects invalid shipment: %s', async (_name, over) => {
    const r = await dispatcher.post('/api/v1/shipments').send(body({ customerId: ids.U.customer, ...over }));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect(r.body.error.details.length).toBeGreaterThan(0);
  });

  test('staff must name a customer in their own tenant', async () => {
    expect((await dispatcher.post('/api/v1/shipments').send(body())).status).toBe(400);
    expect((await dispatcher.post('/api/v1/shipments').send(body({ customerId: ids.U.otherCustomer }))).status).toBe(400);
  });

  test('Idempotency-Key replays the first response and rejects a different body', async () => {
    const b = body({ customerId: ids.U.customer });
    const r1 = await dispatcher.post('/api/v1/shipments').set('Idempotency-Key', 'create-ship-0001').send(b);
    const r2 = await dispatcher.post('/api/v1/shipments').set('Idempotency-Key', 'create-ship-0001').send(b);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.headers['idempotent-replay']).toBe('true');
    expect(r2.body.data.id).toBe(r1.body.data.id);
    const r3 = await dispatcher.post('/api/v1/shipments').set('Idempotency-Key', 'create-ship-0001').send({ ...b, weightKg: 99 });
    expect(r3.status).toBe(409);
    expect(r3.body.error.code).toBe('IDEMPOTENCY_MISMATCH');
  });
});

describe('listing, filtering and visibility', () => {
  test('pagination, filtering and whitelisted sorting', async () => {
    const r = await dispatcher.get('/api/v1/shipments?status=READY_FOR_DISPATCH&pageSize=3&sort=promisedBy:asc');
    expect(r.status).toBe(200);
    expect(r.body.data.length).toBeLessThanOrEqual(3);
    expect(r.body.meta.total).toBeGreaterThanOrEqual(r.body.data.length);
    expect(r.body.data.every((s) => s.status === 'READY_FOR_DISPATCH')).toBe(true);
    expect((await dispatcher.get('/api/v1/shipments?sort=password:asc')).status).toBe(400);
    expect((await dispatcher.get('/api/v1/shipments?pageSize=1000')).status).toBe(400);
  });

  test('search text is parameterised (SQL injection attempt is just a search string)', async () => {
    const r = await dispatcher.get(`/api/v1/shipments?q=${encodeURIComponent("' OR 1=1; DROP TABLE shipments; --")}`);
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual([]);
  });

  test('customers only see their own shipments', async () => {
    const r = await customer.get('/api/v1/shipments?pageSize=100');
    expect(r.body.data.length).toBeGreaterThan(0);
    const owners = await many('SELECT DISTINCT customer_id FROM shipments WHERE id = ANY($1::uuid[])', [r.body.data.map((s) => s.id)]);
    expect(owners).toEqual([{ customer_id: ids.U.customer }]);
  });

  test("a customer gets 404 (not 403) for another customer's shipment", async () => {
    const other = (await customer2.get('/api/v1/shipments?pageSize=1')).body.data[0];
    expect((await customer.get(`/api/v1/shipments/${other.id}`)).status).toBe(404);
  });

  test('drivers only see shipments on their own assignments', async () => {
    const r = await driver.get('/api/v1/shipments?pageSize=100');
    const drivers = await many('SELECT DISTINCT a.driver_id FROM shipments s JOIN dispatch_assignments a ON a.id=s.assignment_id WHERE s.id = ANY($1::uuid[])', [r.body.data.map((s) => s.id)]);
    expect(drivers).toEqual([{ driver_id: ids.D.d1 }]); // current trip + own delivery history only
    expect(r.body.data.filter((s) => s.assignment_id === ids.A1)).toHaveLength(2);
  });
});

describe('status lifecycle', () => {
  test('warehouse moves CREATED -> AT_WAREHOUSE -> READY via scans; rescans are idempotent', async () => {
    const s = (await dispatcher.post('/api/v1/shipments').send(body({ customerId: ids.U.customer }))).body.data;
    const scan = (scanType) => warehouse.post(`/api/v1/warehouses/${ids.W1}/scans`).send({ barcode: s.tracking_number, scanType });
    expect((await scan('SORTED')).status).toBe(409);
    expect((await scan('INTAKE')).status).toBe(201);
    expect((await scan('INTAKE')).body.data.duplicate).toBe(true);
    const sorted = await scan('SORTED');
    expect(sorted.body.data.shipment.status).toBe('READY_FOR_DISPATCH');
    expect((await scan('LOADED')).status).toBe(409);
  });

  test('invalid transitions are rejected by the state machine', async () => {
    const s = (await dispatcher.post('/api/v1/shipments').send(body({ customerId: ids.U.customer }))).body.data;
    const r = await dispatcher.patch(`/api/v1/shipments/${s.id}/status`).send({ status: 'IN_TRANSIT' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('INVALID_TRANSITION');
    expect(r.body.error.details.allowed).toContain('AT_WAREHOUSE');
  });

  test('DELIVERED and ASSIGNED cannot be set through the generic endpoint', async () => {
    const s = (await dispatcher.get('/api/v1/shipments?status=READY_FOR_DISPATCH&pageSize=1')).body.data[0];
    expect((await dispatcher.patch(`/api/v1/shipments/${s.id}/status`).send({ status: 'ASSIGNED' })).status).toBe(403);
    expect((await dispatcher.patch(`/api/v1/shipments/${s.id}/status`).send({ status: 'DELIVERED' })).status).toBe(403);
  });

  test('stale version is rejected (optimistic concurrency)', async () => {
    const s = (await dispatcher.post('/api/v1/shipments').send(body({ customerId: ids.U.customer }))).body.data;
    const r = await dispatcher.patch(`/api/v1/shipments/${s.id}/status`).send({ status: 'AT_WAREHOUSE', version: s.version + 5 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('STALE_VERSION');
  });

  test('cancellation records reason; cancelled shipments are terminal', async () => {
    const s = (await dispatcher.post('/api/v1/shipments').send(body({ customerId: ids.U.customer }))).body.data;
    expect((await dispatcher.post(`/api/v1/shipments/${s.id}/cancel`).send({ reason: 'Customer changed mind' })).body.data.status).toBe('CANCELLED');
    expect((await dispatcher.post(`/api/v1/shipments/${s.id}/cancel`).send({ reason: 'again' })).status).toBe(409);
    expect((await customer.post(`/api/v1/shipments/${s.id}/cancel`).send({ reason: 'customer' })).status).toBe(403);
  });

  test('label generation is clearly marked as a mock', async () => {
    const s = (await dispatcher.get('/api/v1/shipments?pageSize=1')).body.data[0];
    const r = await dispatcher.get(`/api/v1/shipments/${s.id}/label`);
    expect(r.body.data).toMatchObject({ isMock: true, provider: 'mock-label-service', trackingNumber: s.tracking_number });
  });
});
