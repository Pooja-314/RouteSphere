import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { many, one, pool } from '../src/lib/db.js';
import { setFlag } from '../src/lib/flags.js';
import { fallbackPlan } from '../src/modules/routes.js';
import { as, clearTokens, freshDb, futureIso, servicesUp } from './helpers.js';

let ids, admin, dispatcher, customer, up;
beforeAll(async () => {
  ids = await freshDb();
  clearTokens();
  up = await servicesUp();
  [admin, dispatcher, customer] = await Promise.all(['admin', 'dispatcher', 'customer'].map((u) => as(`${u}@routesphere.dev`)));
});
afterAll(async () => { for (const f of ['routing.force_fail', 'worker.pause_notifications', 'notifications.provider_down', 'ai.provider_down', 'agent.inject_unsafe_proposal']) await setFlag(f, false); await setFlag('ai.enabled', true); await pool.end(); });

const readyIds = async () => (await many(`SELECT id FROM shipments WHERE tenant_id=$1 AND status='READY_FOR_DISPATCH' ORDER BY weight_kg LIMIT 4`, [ids.t1])).map((r) => r.id);

describe('route planning', () => {
  test('optimizes through the routing service and persists the plan for an assignment', async () => {
    if (!up) return;
    const r = await dispatcher.post('/api/v1/routes/optimize').send({ shipmentIds: await readyIds(), vehicleIds: [ids.V.v2, ids.V.v3], depotWarehouseId: ids.W1, assignmentId: ids.A1 });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ algorithm: 'insertion+2opt', isEstimated: true });
    expect(r.body.data.routes.flatMap((x) => x.sequence)).toHaveLength(4);
    const plan = await one('SELECT algorithm, is_estimated FROM route_plans WHERE id=$1', [r.body.data.routePlanId]);
    expect(plan).toEqual({ algorithm: 'insertion+2opt', is_estimated: true });
    expect((await many('SELECT * FROM route_stops WHERE route_plan_id=$1', [r.body.data.routePlanId])).length).toBeGreaterThan(0);
  });

  test('route calculation failure falls back to a degraded single-vehicle planner', async () => {
    await setFlag('routing.force_fail', true);
    const one_ = await dispatcher.post('/api/v1/routes/optimize').send({ shipmentIds: await readyIds(), vehicleIds: [ids.V.v2], depotWarehouseId: ids.W1 });
    const multi = await dispatcher.post('/api/v1/routes/optimize').send({ shipmentIds: await readyIds(), vehicleIds: [ids.V.v2, ids.V.v3], depotWarehouseId: ids.W1 });
    await setFlag('routing.force_fail', false);
    expect(one_.status).toBe(200);
    expect(one_.body.data).toMatchObject({ fallback: true, algorithm: 'fallback-nearest-neighbour' });
    expect(one_.body.data.warnings[0]).toMatch(/unavailable/);
    expect(multi.status).toBe(400);
    expect(multi.body.error.details.degraded).toBe(true);
  });

  test('fallback planner visits every stop once', () => {
    const stops = [{ id: 'a', lat: 30.70, lng: 76.70, demandKg: 1 }, { id: 'b', lat: 30.75, lng: 76.80, demandKg: 1 }, { id: 'c', lat: 30.71, lng: 76.71, demandKg: 1 }];
    const p = fallbackPlan({ lat: 30.70, lng: 76.69 }, stops, { id: 'v' });
    expect(p.routes[0].sequence.map((s) => s.stopId)).toEqual(['a', 'c', 'b']);
  });

  test('rejects vehicles and shipments from other tenants', async () => {
    const r = await dispatcher.post('/api/v1/routes/optimize').send({ shipmentIds: await readyIds(), vehicleIds: [ids.V.other], depotWarehouseId: ids.W1 });
    expect(r.status).toBe(404);
  });

  test('Dijkstra vs A* comparison', async () => {
    if (!up) return;
    const r = await dispatcher.post('/api/v1/routes/compare').send({ from: { lat: 30.65, lng: 76.7 }, to: { lat: 30.76, lng: 76.85 } });
    expect(r.body.sameCost).toBe(true);
  });
});

describe('tracking through the API', () => {
  test('fleet positions, ETA and fleet report', async () => {
    if (!up) return;
    const pos = (await dispatcher.get('/api/v1/tracking/positions')).body.data;
    expect(pos.find((p) => p.vehicle_id === ids.V.v1)).toMatchObject({ plate: 'CH01-SYN-1001' });
    const s = await one(`SELECT id FROM shipments WHERE assignment_id=$1 LIMIT 1`, [ids.A1]);
    const t = (await dispatcher.get(`/api/v1/tracking/shipments/${s.id}`)).body.data;
    expect(t.live).toBe(true);
    expect(t.eta.isEstimate).toBe(true);
    const rep = (await dispatcher.get('/api/v1/tracking/fleet-report')).body.data;
    expect(rep.totals.vehicles).toBe(6);
  });

  test('driver GPS goes through assignment checks to the tracking service', async () => {
    if (!up) return;
    const drv = await as('driver@routesphere.dev');
    const r = await drv.post('/api/v1/tracking/events').send({ events: [{ eventId: `drv-${Date.now()}`, lat: 30.735, lng: 76.778, speedKmh: 20, eventTime: new Date().toISOString() }] });
    expect(r.status).toBe(202);
    expect(r.body.results[0].status).toBe('accepted');
  });
});

describe('fleet, maintenance, warehouse and analytics', () => {
  test('vehicle registration validates and prevents duplicates', async () => {
    const v = { plate: 'ch01-syn-7777', model: 'Tata Ace', vehicleType: 'VAN', capacityKg: 700 };
    const r = await admin.post('/api/v1/fleet/vehicles').send(v);
    expect(r.status).toBe(201);
    expect(r.body.data.plate).toBe('CH01-SYN-7777');
    expect((await admin.post('/api/v1/fleet/vehicles').send(v)).status).toBe(409);
    expect((await admin.post('/api/v1/fleet/vehicles').send({ ...v, plate: 'x', capacityKg: -1 })).status).toBe(400);
    expect((await dispatcher.post('/api/v1/fleet/vehicles').send({ ...v, plate: 'CH01-SYN-7778' })).status).toBe(403);
  });

  test('odometer cannot go backwards on fuel records', async () => {
    expect((await admin.post(`/api/v1/fleet/vehicles/${ids.V.v2}/fuel`).send({ liters: 30, cost: 2800, odometerKm: 100 })).status).toBe(409);
    expect((await admin.post(`/api/v1/fleet/vehicles/${ids.V.v2}/fuel`).send({ liters: 30, cost: 2800, odometerKm: 29000 })).status).toBe(201);
  });

  test('maintenance cannot start on a vehicle in use; completing frees the vehicle', async () => {
    const m = (await admin.post('/api/v1/fleet/maintenance').send({ vehicleId: ids.V.v1, maintenanceType: 'SERVICE', description: 'Oil change', scheduledFor: futureIso(48) })).body.data;
    expect((await admin.patch(`/api/v1/fleet/maintenance/${m.id}`).send({ status: 'IN_PROGRESS' })).body.error.code).toBe('VEHICLE_IN_USE');
    const m2 = (await admin.post('/api/v1/fleet/maintenance').send({ vehicleId: ids.V.v6, maintenanceType: 'TYRES', description: 'Rotate', scheduledFor: futureIso(1) })).body.data;
    await admin.patch(`/api/v1/fleet/maintenance/${m2.id}`).send({ status: 'IN_PROGRESS' });
    expect((await one('SELECT status FROM vehicles WHERE id=$1', [ids.V.v6])).status).toBe('MAINTENANCE');
    await admin.patch(`/api/v1/fleet/maintenance/${m2.id}`).send({ status: 'COMPLETED', cost: 1200 });
    expect((await one('SELECT status FROM vehicles WHERE id=$1', [ids.V.v6])).status).toBe('AVAILABLE');
    expect((await admin.patch(`/api/v1/fleet/maintenance/${m2.id}`).send({ status: 'IN_PROGRESS' })).status).toBe(409);
  });

  test('driver registration validates licence expiry', async () => {
    expect((await admin.post('/api/v1/drivers').send({ name: 'New Driver', phone: '+919811111111', licenseNumber: 'PB-SYN-9999', licenseExpiry: '2020-01-01' })).status).toBe(400);
    expect((await admin.post('/api/v1/drivers').send({ name: 'New Driver', phone: '+919811111111', licenseNumber: 'PB-SYN-9999', licenseExpiry: '2030-01-01' })).status).toBe(201);
  });

  test('analytics overview and warehouse activity', async () => {
    const a = (await dispatcher.get('/api/v1/analytics/overview')).body.data;
    expect(a.kpi.delivered).toBe(14);
    expect(a.daily).toHaveLength(14);
    expect(a.workload.length).toBeGreaterThan(0);
    const w = (await dispatcher.get(`/api/v1/warehouses/${ids.W1}/activity`)).body.data;
    expect(Array.isArray(w.queue)).toBe(true);
  });

  test('notifications are private to their recipient', async () => {
    const n = await one(`INSERT INTO notifications(tenant_id, user_id, kind, title, body, dedupe_key) VALUES ($1,$2,'X','t','b','op-test-1') RETURNING id`, [ids.t1, ids.U.customer]);
    expect((await dispatcher.post(`/api/v1/notifications/${n.id}/read`)).status).toBe(404);
    expect((await customer.post(`/api/v1/notifications/${n.id}/read`)).status).toBe(200);
    expect((await customer.get('/api/v1/notifications')).body.unread).toBe(0);
  });
});

describe('incident simulation', () => {
  test.each(['route_calculation_failure', 'notification_outage', 'queue_backlog', 'ai_provider_outage', 'unsafe_agent_action'])('%s: simulate -> contain -> resolve', async (scenario) => {
    const i = (await admin.post('/api/v1/incidents/simulate').send({ scenario })).body.data;
    expect(i.status).toBe('OPEN');
    const flags = Object.fromEntries((await admin.get('/api/v1/admin/flags')).body.data.map((f) => [f.key, f.enabled]));
    if (scenario === 'ai_provider_outage') expect(flags['ai.provider_down']).toBe(true);
    if (scenario === 'unsafe_agent_action') expect(JSON.stringify(i.timeline)).toMatch(/ESCALATED/);
    expect((await admin.post(`/api/v1/incidents/${i.id}/contain`)).body.data.status).toBe('CONTAINED');
    const res = await admin.post(`/api/v1/incidents/${i.id}/resolve`).send({ rootCause: 'Simulated fault flag; fixed by clearing flag and verifying recovery.' });
    expect(res.body.data.status).toBe('RESOLVED');
    const after = Object.fromEntries((await admin.get('/api/v1/admin/flags')).body.data.map((f) => [f.key, f.enabled]));
    expect(after).toMatchObject({ 'routing.force_fail': false, 'notifications.provider_down': false, 'ai.provider_down': false, 'ai.enabled': true, 'agent.inject_unsafe_proposal': false });
    const detail = (await admin.get(`/api/v1/incidents/${i.id}`)).body.data;
    expect(detail.timeline.map((t) => t.action)).toEqual(expect.arrayContaining(['detected', 'contained', 'recovered', 'resolved']));
  });

  test.each(['gps_incorrect_position', 'gps_delayed_ingestion'])('%s quarantines / keeps late events without moving the projection', async (scenario) => {
    if (!up) return;
    const before = await one('SELECT event_id FROM vehicle_positions WHERE vehicle_id=$1', [ids.V.v1]);
    const i = (await admin.post('/api/v1/incidents/simulate').send({ scenario })).body.data;
    const statuses = JSON.stringify(i.timeline);
    expect(statuses).toMatch(scenario === 'gps_incorrect_position' ? /quarantined/ : /late/);
    expect((await one('SELECT event_id FROM vehicle_positions WHERE vehicle_id=$1', [ids.V.v1])).event_id).toBe(before.event_id);
  });

  test('only admins run simulations; metrics require settings permission', async () => {
    expect((await dispatcher.post('/api/v1/incidents/simulate').send({ scenario: 'queue_backlog' })).status).toBe(403);
    expect((await admin.post('/api/v1/incidents/simulate').send({ scenario: 'rm -rf' })).status).toBe(400);
    expect((await dispatcher.get('/api/v1/metrics')).status).toBe(403);
    const m = await admin.get('/api/v1/metrics');
    expect(m.status).toBe(200);
    expect(m.body.data.http.length).toBeGreaterThan(0);
  });
});
