import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { many, one, pool } from '../src/lib/db.js';
import { as, clearTokens, freshDb } from './helpers.js';

let ids, dispatcher, driver, admin;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');

beforeAll(async () => {
  ids = await freshDb();
  clearTokens();
  [dispatcher, driver, admin] = await Promise.all(['dispatcher', 'driver', 'admin'].map((u) => as(`${u}@routesphere.dev`)));
});
afterAll(() => pool.end());

const ready = () => many(`SELECT id, weight_kg FROM shipments WHERE tenant_id=$1 AND status='READY_FOR_DISPATCH' AND assignment_id IS NULL AND NOT is_delayed ORDER BY weight_kg`, [ids.t1]);
const assign = (b, key) => dispatcher.post('/api/v1/dispatch/assignments').set('Idempotency-Key', key).send(b);

describe('dispatch assignment', () => {
  test('requires an Idempotency-Key', async () => {
    const s = await ready();
    const r = await dispatcher.post('/api/v1/dispatch/assignments').send({ driverId: ids.D.d2, vehicleId: ids.V.v2, shipmentIds: [s[0].id] });
    expect(r.status).toBe(400);
  });

  test('vehicle capacity exceeded is rejected and nothing changes', async () => {
    const s = await ready();
    const r = await assign({ driverId: ids.D.d2, vehicleId: ids.V.v5, shipmentIds: [s.at(-1).id] }, 'cap-test-0001'); // 40 kg motorbike
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CAPACITY_EXCEEDED');
    expect((await one('SELECT status FROM drivers WHERE id=$1', [ids.D.d2])).status).toBe('AVAILABLE');
    expect((await one('SELECT status FROM shipments WHERE id=$1', [s.at(-1).id])).status).toBe('READY_FOR_DISPATCH');
  });

  test('unavailable driver, vehicle in maintenance, and non-ready shipments are rejected', async () => {
    const s = await ready();
    expect((await assign({ driverId: ids.D.d1, vehicleId: ids.V.v2, shipmentIds: [s[0].id] }, 'unav-0001')).body.error.code).toBe('DRIVER_UNAVAILABLE');
    expect((await assign({ driverId: ids.D.d2, vehicleId: ids.V.v4, shipmentIds: [s[0].id] }, 'unav-0002')).body.error.code).toBe('VEHICLE_UNAVAILABLE');
    const created = await one(`SELECT id FROM shipments WHERE tenant_id=$1 AND status='CREATED' LIMIT 1`, [ids.t1]);
    expect((await assign({ driverId: ids.D.d2, vehicleId: ids.V.v2, shipmentIds: [created.id] }, 'unav-0003')).body.error.code).toBe('SHIPMENT_NOT_READY');
    expect((await assign({ driverId: ids.D.other, vehicleId: ids.V.v2, shipmentIds: [s[0].id] }, 'unav-0004')).status).toBe(404);
  });

  test('concurrent assignment of the same driver: exactly one wins, no double booking', async () => {
    const s = await ready();
    const results = await Promise.all([
      assign({ driverId: ids.D.d2, vehicleId: ids.V.v2, shipmentIds: [s[0].id] }, 'race-0001'),
      assign({ driverId: ids.D.d2, vehicleId: ids.V.v6, shipmentIds: [s[1].id] }, 'race-0002'),
      assign({ driverId: ids.D.d2, vehicleId: ids.V.v3, shipmentIds: [s[2].id] }, 'race-0003'),
    ]);
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([201, 409, 409]);
    const active = await many(`SELECT id FROM dispatch_assignments WHERE driver_id=$1 AND status IN ('ASSIGNED','IN_PROGRESS')`, [ids.D.d2]);
    expect(active).toHaveLength(1);
    const losers = results.filter((r) => r.status === 409).map((r) => r.body.error.code);
    expect(losers.every((c) => ['DRIVER_UNAVAILABLE', 'DOUBLE_BOOKING'].includes(c))).toBe(true);
  });

  test('retrying with the same Idempotency-Key does not create a second assignment', async () => {
    const s = await ready();
    const b = { driverId: ids.D.d3, vehicleId: ids.V.v3, shipmentIds: [s[0].id, s[1].id] };
    const [r1, r2] = [await assign(b, 'retry-0001'), await assign(b, 'retry-0001')];
    expect(r1.status).toBe(201);
    expect(r2.body.data.id).toBe(r1.body.data.id);
    expect(await many('SELECT id FROM dispatch_assignments WHERE driver_id=$1', [ids.D.d3])).toHaveLength(5); // 4 seeded history + 1 new
  });

  test('cancelling an assignment releases driver, vehicle and shipments', async () => {
    const a = await one(`SELECT id FROM dispatch_assignments WHERE driver_id=$1 AND status='ASSIGNED'`, [ids.D.d3]);
    const r = await dispatcher.post(`/api/v1/dispatch/assignments/${a.id}/cancel`).send({ reason: 'Vehicle swap' });
    expect(r.status).toBe(200);
    expect((await one('SELECT status FROM drivers WHERE id=$1', [ids.D.d3])).status).toBe('AVAILABLE');
    expect((await one('SELECT status FROM vehicles WHERE id=$1', [ids.V.v3])).status).toBe('AVAILABLE');
    const ships = await many('SELECT status, assignment_id FROM shipments WHERE id IN (SELECT shipment_id FROM shipment_status_history WHERE reason LIKE $1)', ['Assignment cancelled%']);
    expect(ships.length).toBe(2);
    expect(ships.every((x) => x.status === 'READY_FOR_DISPATCH' && x.assignment_id === null)).toBe(true);
  });

  test('cannot cancel an assignment with a shipment in transit', async () => {
    const r = await dispatcher.post(`/api/v1/dispatch/assignments/${ids.A1}/cancel`).send({ reason: 'test' });
    expect(r.body.error.code).toBe('SHIPMENT_IN_TRANSIT');
  });

  test('drivers only see their own assignments', async () => {
    const r = await driver.get('/api/v1/dispatch/assignments');
    expect(r.body.data.every((a) => a.driver_id === ids.D.d1)).toBe(true);
    const other = await one('SELECT id FROM dispatch_assignments WHERE driver_id=$1 LIMIT 1', [ids.D.d2]);
    expect((await driver.get(`/api/v1/dispatch/assignments/${other.id}`)).status).toBe(404);
    expect((await driver.post('/api/v1/dispatch/assignments').set('Idempotency-Key', 'drv-0001').send({})).status).toBe(403);
  });
});

describe('delivery proof', () => {
  const deliver = (agent, id, file, name = 'proof.png') => agent.post(`/api/v1/deliveries/${id}`).field('recipientName', 'R. Kumar').attach('proof', file, name);

  test('rejects files whose content is not an image or PDF, even if named .png', async () => {
    const s = await one(`SELECT id FROM shipments WHERE assignment_id=$1 LIMIT 1`, [ids.A1]);
    const r = await deliver(driver, s.id, Buffer.from('<script>alert(1)</script>'), 'evil.png');
    expect(r.status).toBe(415);
  });

  test('requires a file and IN_TRANSIT status', async () => {
    const s = await one(`SELECT id FROM shipments WHERE assignment_id=$1 LIMIT 1`, [ids.A1]);
    expect((await driver.post(`/api/v1/deliveries/${s.id}`).field('recipientName', 'X Y')).status).toBe(400);
    const notMine = await one(`SELECT id FROM shipments WHERE tenant_id=$1 AND status='READY_FOR_DISPATCH' LIMIT 1`, [ids.t1]);
    expect((await deliver(driver, notMine.id, PNG)).status).toBe(404); // not on driver's assignment
  });

  test('delivering both trip shipments completes the assignment and frees driver/vehicle', async () => {
    const ships = await many(`SELECT id FROM shipments WHERE assignment_id=$1`, [ids.A1]);
    for (const s of ships) {
      const r = await deliver(driver, s.id, PNG);
      expect(r.status).toBe(201);
      expect(r.body.data.proof).toMatchObject({ mime: 'image/png', recipientName: 'R. Kumar' });
    }
    expect((await deliver(driver, ships[0].id, PNG)).body.error.code).toBe('ALREADY_DELIVERED');
    expect((await one('SELECT status FROM dispatch_assignments WHERE id=$1', [ids.A1])).status).toBe('COMPLETED');
    expect((await one('SELECT status FROM drivers WHERE id=$1', [ids.D.d1])).status).toBe('AVAILABLE');
    expect((await one('SELECT status FROM vehicles WHERE id=$1', [ids.V.v1])).status).toBe('AVAILABLE');
    const file = await admin.get(`/api/v1/deliveries/${ships[0].id}/proof`);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['content-security-policy']).toBe("default-src 'none'");
  });
});
