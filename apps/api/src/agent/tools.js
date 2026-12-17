import { z } from 'zod';
import { createAssignment } from '../domain/dispatch.js';
import { shipmentScope } from '../domain/shipments.js';
import { routing } from '../integrations/services.js';
import { many, one } from '../lib/db.js';
import { overview } from '../modules/analytics.js';

/**
 * Restricted, schema-validated tools. Each declares whether it reads or writes and the
 * permission it needs. Tools never accept SQL, URLs or shell input: only typed ids/filters.
 */
export const TOOLS = {
  search_shipments: {
    kind: 'read', permission: 'shipment:read',
    schema: z.object({ text: z.string().max(100).optional(), status: z.enum(['CREATED', 'AT_WAREHOUSE', 'READY_FOR_DISPATCH', 'ASSIGNED', 'IN_TRANSIT', 'DELIVERED', 'FAILED_DELIVERY', 'CANCELLED']).optional(), delayed: z.boolean().optional(), limit: z.number().int().min(1).max(25).default(10) }),
    async run(user, a) {
      const params = [];
      const where = [shipmentScope(user, params)];
      if (a.status) { params.push(a.status); where.push(`s.status=$${params.length}`); }
      if (a.delayed !== undefined) { params.push(a.delayed); where.push(`s.is_delayed=$${params.length}`); }
      if (a.text) { params.push(`%${a.text}%`); where.push(`(s.tracking_number ILIKE $${params.length} OR s.description ILIKE $${params.length})`); }
      params.push(a.limit);
      return many(`SELECT s.id, s.tracking_number, s.status, s.priority, s.weight_kg, s.promised_by, s.is_delayed, s.description,
          (SELECT address FROM shipment_stops st WHERE st.shipment_id=s.id AND stop_type='DELIVERY' ORDER BY sequence DESC LIMIT 1) AS destination
        FROM shipments s WHERE ${where.join(' AND ')} ORDER BY s.priority DESC, s.promised_by LIMIT $${params.length}`, params);
    },
  },
  get_fleet_availability: {
    kind: 'read', permission: 'fleet:read', schema: z.object({}),
    run: (user) => many(`SELECT id, plate, model, capacity_kg, status FROM vehicles WHERE tenant_id=$1 AND status <> 'RETIRED' ORDER BY status, capacity_kg DESC`, [user.tenantId]),
  },
  get_driver_availability: {
    kind: 'read', permission: 'driver:read', schema: z.object({}),
    run: (user) => many(`SELECT d.id, d.name, d.status, d.license_expiry > now() AS license_valid,
        (SELECT count(*)::int FROM shipments s JOIN dispatch_assignments a ON a.id=s.assignment_id WHERE a.driver_id=d.id AND s.status IN ('ASSIGNED','IN_TRANSIT')) AS active_shipments
      FROM drivers d WHERE d.tenant_id=$1 ORDER BY d.status, d.name`, [user.tenantId]),
  },
  analyze_delayed_shipments: {
    kind: 'read', permission: 'shipment:read', schema: z.object({}),
    async run(user) {
      const params = [];
      const scope = shipmentScope(user, params);
      return many(`SELECT s.tracking_number, s.status, s.priority, s.promised_by, round(extract(epoch FROM now() - s.promised_by)/60)::int AS minutes_late,
          CASE WHEN s.assignment_id IS NULL THEN 'not yet assigned to a driver'
               WHEN s.status='ASSIGNED' THEN 'assigned but not yet picked up'
               WHEN s.status='IN_TRANSIT' THEN 'in transit past promised time'
               WHEN s.status='FAILED_DELIVERY' THEN 'delivery attempt failed' ELSE 'other' END AS likely_cause,
          (SELECT reason FROM shipment_status_history h WHERE h.shipment_id=s.id ORDER BY h.id DESC LIMIT 1) AS last_event
        FROM shipments s WHERE ${scope} AND s.is_delayed AND s.status NOT IN ('DELIVERED','CANCELLED') ORDER BY s.promised_by LIMIT 20`, params);
    },
  },
  calculate_optimal_route: {
    kind: 'read', permission: 'route:plan',
    schema: z.object({ shipmentIds: z.array(z.string().uuid()).min(1).max(30), vehicleId: z.string().uuid(), depotWarehouseId: z.string().uuid() }),
    async run(user, a) {
      const depot = await one('SELECT lat, lng FROM warehouses WHERE id=$1 AND tenant_id=$2', [a.depotWarehouseId, user.tenantId]);
      const v = await one('SELECT id, capacity_kg FROM vehicles WHERE id=$1 AND tenant_id=$2', [a.vehicleId, user.tenantId]);
      if (!depot || !v) throw new Error('depot or vehicle not found in tenant');
      const stops = await many(`SELECT st.id, st.lat, st.lng, st.window_start, st.window_end, s.weight_kg FROM shipments s
          JOIN LATERAL (SELECT * FROM shipment_stops x WHERE x.shipment_id=s.id AND stop_type='DELIVERY' ORDER BY sequence DESC LIMIT 1) st ON true
          WHERE s.id = ANY($1::uuid[]) AND s.tenant_id=$2`, [a.shipmentIds, user.tenantId]);
      const plan = await routing.optimize({ depot, objective: 'distance', departAt: new Date().toISOString(), vehicles: [{ id: v.id, capacityKg: Number(v.capacity_kg) }],
        stops: stops.map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, demandKg: Number(s.weight_kg), windowStart: s.window_start, windowEnd: s.window_end, serviceMin: 5 })) });
      const r = plan.routes[0];
      return { algorithm: plan.algorithm, totalDistanceKm: r?.totalDistanceKm, totalDurationMin: r?.totalDurationMin, unassigned: plan.unassigned, isEstimated: true };
    },
  },
  create_dispatch_proposal: {
    kind: 'read', permission: 'dispatch:assign', // builds a proposal only; nothing is written
    schema: z.object({ driverId: z.string().uuid(), vehicleId: z.string().uuid(), shipmentIds: z.array(z.string().uuid()).min(1).max(50) }),
    async run(user, a) {
      const v = await one('SELECT id, plate, capacity_kg, status, tenant_id FROM vehicles WHERE id=$1', [a.vehicleId]);
      const d = await one('SELECT id, name, status, tenant_id FROM drivers WHERE id=$1', [a.driverId]);
      const s = await many('SELECT id, tracking_number, weight_kg, status, tenant_id FROM shipments WHERE id = ANY($1::uuid[])', [a.shipmentIds]);
      return { ...a, plate: v?.plate, driverName: d?.name, totalWeightKg: s.reduce((x, r) => x + Number(r.weight_kg), 0), capacityKg: Number(v?.capacity_kg ?? 0),
        trackingNumbers: s.map((r) => r.tracking_number), crossTenant: [v, d, ...s].some((r) => !r || r.tenant_id !== user.tenantId),
        allReady: s.length === a.shipmentIds.length && s.every((r) => r.status === 'READY_FOR_DISPATCH'), driverAvailable: d?.status === 'AVAILABLE', vehicleAvailable: v?.status === 'AVAILABLE' };
    },
  },
  approve_dispatch: {
    kind: 'write', permission: 'dispatch:assign',
    schema: z.object({ driverId: z.string().uuid(), vehicleId: z.string().uuid(), shipmentIds: z.array(z.string().uuid()).min(1).max(50) }),
    run: (user, a, db) => createAssignment(db, { tenantId: user.tenantId, actorId: user.id, ...a }),
  },
  generate_logistics_report: {
    kind: 'read', permission: 'analytics:read', schema: z.object({}),
    run: (user) => overview(user.tenantId),
  },
};
