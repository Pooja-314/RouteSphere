import express from 'express';
import { z } from 'zod';
import { routing } from '../integrations/services.js';
import { audit } from '../lib/audit.js';
import { many, one, tx } from '../lib/db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { flag } from '../lib/flags.js';
import { ah, parse } from '../lib/http.js';
import { logger } from '../lib/logger.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();

const haversine = (a, b) => {
  const R = 6371, r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

/** Degraded-mode planner used when the routing service is down: greedy nearest neighbour, no time windows. */
export function fallbackPlan(depot, stops, vehicle) {
  const left = [...stops];
  const seq = [];
  let cur = depot, dist = 0;
  while (left.length) {
    left.sort((x, y) => haversine(cur, x) - haversine(cur, y));
    const nxt = left.shift();
    const leg = haversine(cur, nxt) * 1.3; // road factor
    dist += leg;
    seq.push({ stopId: nxt.id, lat: nxt.lat, lng: nxt.lng, distanceFromPrevKm: Math.round(leg * 100) / 100 });
    cur = nxt;
  }
  return {
    algorithm: 'fallback-nearest-neighbour', isEstimated: true, fallback: true,
    routes: [{ vehicleId: vehicle.id, sequence: seq, totalDistanceKm: Math.round(dist * 100) / 100, totalDurationMin: Math.round((dist / 30) * 600) / 10, loadKg: stops.reduce((a, s) => a + s.demandKg, 0), geometry: [depot, ...seq].map((p) => [p.lat, p.lng]) }],
    unassigned: [], warnings: ['Routing service unavailable: time windows and capacity splitting were not optimised'],
  };
}

const optimizeSchema = z.object({
  shipmentIds: z.array(z.string().uuid()).min(1).max(60),
  vehicleIds: z.array(z.string().uuid()).min(1).max(10),
  depotWarehouseId: z.string().uuid(),
  objective: z.enum(['distance', 'time']).default('distance'),
  assignmentId: z.string().uuid().optional(),
});

router.post('/optimize', requirePermission('route:plan'), ah(async (req, res) => {
  const b = parse(optimizeSchema, req.body);
  const t = req.user.tenantId;
  const depot = await one('SELECT id, lat, lng FROM warehouses WHERE id=$1 AND tenant_id=$2', [b.depotWarehouseId, t]);
  if (!depot) throw notFound('Depot warehouse');
  const vehicles = await many('SELECT id, plate, capacity_kg FROM vehicles WHERE id = ANY($1::uuid[]) AND tenant_id=$2', [b.vehicleIds, t]);
  if (vehicles.length !== b.vehicleIds.length) throw notFound('One or more vehicles');
  const stops = await many(`SELECT st.id, st.lat, st.lng, st.window_start, st.window_end, s.weight_kg, s.id AS shipment_id
      FROM shipments s JOIN LATERAL (SELECT * FROM shipment_stops x WHERE x.shipment_id=s.id AND x.stop_type='DELIVERY' ORDER BY sequence DESC LIMIT 1) st ON true
      WHERE s.id = ANY($1::uuid[]) AND s.tenant_id=$2`, [b.shipmentIds, t]);
  if (stops.length !== b.shipmentIds.length) throw notFound('One or more shipments');
  const payload = {
    depot: { lat: depot.lat, lng: depot.lng }, objective: b.objective, departAt: new Date().toISOString(),
    vehicles: vehicles.map((v) => ({ id: v.id, capacityKg: Number(v.capacity_kg) })),
    stops: stops.map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, demandKg: Number(s.weight_kg), windowStart: s.window_start, windowEnd: s.window_end, serviceMin: 5 })),
  };
  let plan;
  try {
    if (await flag('routing.force_fail')) throw new Error('routing.force_fail flag is on');
    plan = await routing.optimize(payload);
  } catch (e) {
    if (e.code === 'UPSTREAM_REJECTED') throw e;
    logger.warn({ requestId: req.id, reason: e.message }, 'routing degraded to fallback');
    if (vehicles.length !== 1) throw badRequest('Routing service unavailable; fallback planner supports a single vehicle only', { degraded: true });
    plan = fallbackPlan(payload.depot, payload.stops.map((s) => ({ ...s })), vehicles[0]);
  }
  if (b.assignmentId) {
    const a = await one('SELECT id, vehicle_id FROM dispatch_assignments WHERE id=$1 AND tenant_id=$2', [b.assignmentId, t]);
    if (!a) throw notFound('Assignment');
    const r = plan.routes.find((x) => x.vehicleId === a.vehicle_id) ?? plan.routes[0];
    plan.routePlanId = await tx(async (db) => {
      const rp = await db.one(`INSERT INTO route_plans(tenant_id, assignment_id, vehicle_id, algorithm, total_distance_km, total_duration_min, is_estimated, geometry, unassigned, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,true,$7,$8,$9) RETURNING id`, [t, a.id, a.vehicle_id, plan.algorithm, r.totalDistanceKm, r.totalDurationMin, JSON.stringify(r.geometry), JSON.stringify(plan.unassigned), req.user.id]);
      let i = 1;
      for (const s of r.sequence) {
        await db.query('INSERT INTO route_stops(route_plan_id, sequence, shipment_stop_id, lat, lng, eta, distance_from_prev_km) VALUES ($1,$2,$3,$4,$5,$6,$7)', [rp.id, i++, s.stopId, s.lat, s.lng, s.eta ?? null, s.distanceFromPrevKm ?? 0]);
      }
      await audit(req, 'route.plan_saved', 'assignment', a.id, { routePlanId: rp.id, algorithm: plan.algorithm }, db);
      return rp.id;
    });
  }
  res.json({ data: plan });
}));

router.post('/compare', requirePermission('route:plan'), ah(async (req, res) => {
  const p = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
  const b = parse(z.object({ from: p, to: p }), req.body);
  res.json(await routing.compare(b));
}));

router.get('/plans', requirePermission('route:plan'), ah(async (req, res) => {
  res.json({ data: await many(`SELECT rp.id, rp.algorithm, rp.total_distance_km, rp.total_duration_min, rp.is_estimated, rp.created_at, v.plate, rp.assignment_id
    FROM route_plans rp LEFT JOIN vehicles v ON v.id=rp.vehicle_id WHERE rp.tenant_id=$1 ORDER BY rp.created_at DESC LIMIT 50`, [req.user.tenantId]) });
}));
