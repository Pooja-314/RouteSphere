import express from 'express';
import { z } from 'zod';
import { loadScopedShipment } from '../domain/shipments.js';
import { tracking } from '../integrations/services.js';
import { audit } from '../lib/audit.js';
import { many, one } from '../lib/db.js';
import { forbidden, notFound } from '../lib/errors.js';
import { ah, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();
const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d; // ~100 m: enough for a customer, not a home address

async function activeVehicleForDriver(driverId) {
  return one(`SELECT vehicle_id FROM dispatch_assignments WHERE driver_id=$1 AND status IN ('ASSIGNED','IN_PROGRESS')`, [driverId]);
}

router.get('/positions', requirePermission('tracking:read'), ah(async (req, res) => {
  const u = req.user;
  if (u.role === 'CUSTOMER' || u.role === 'WAREHOUSE_OPERATOR') throw forbidden('Fleet positions are restricted');
  let { data } = await tracking.positions(u.tenantId);
  if (u.role === 'DRIVER') {
    const a = await activeVehicleForDriver(u.driverId);
    data = data.filter((p) => p.vehicle_id === a?.vehicle_id);
  }
  const plates = Object.fromEntries((await many('SELECT id, plate, status FROM vehicles WHERE tenant_id=$1', [u.tenantId])).map((v) => [v.id, v]));
  res.json({ data: data.map((p) => ({ ...p, plate: plates[p.vehicle_id]?.plate, vehicle_status: plates[p.vehicle_id]?.status })) });
}));

// Customer-safe tracking for one shipment: coarse position + ETA, never raw history.
router.get('/shipments/:id', requirePermission('shipment:read'), ah(async (req, res) => {
  const s = await loadScopedShipment({ one }, req.user, req.params.id);
  const dest = await one(`SELECT lat, lng, address FROM shipment_stops WHERE shipment_id=$1 AND stop_type='DELIVERY' ORDER BY sequence DESC LIMIT 1`, [s.id]);
  const base = { shipmentId: s.id, status: s.status, trackingNumber: s.tracking_number, promisedBy: s.promised_by, isDelayed: s.is_delayed, destination: dest };
  if (!['ASSIGNED', 'IN_TRANSIT'].includes(s.status) || !s.assignment_id) return res.json({ data: { ...base, live: false } });
  const a = await one('SELECT vehicle_id FROM dispatch_assignments WHERE id=$1', [s.assignment_id]);
  try {
    const [pos, eta] = await Promise.all([tracking.position(s.tenant_id, a.vehicle_id), tracking.eta(s.tenant_id, a.vehicle_id, dest.lat, dest.lng)]);
    const precise = req.user.role !== 'CUSTOMER';
    const p = pos.data;
    res.json({ data: { ...base, live: true, position: { lat: precise ? p.lat : round(p.lat), lng: precise ? p.lng : round(p.lng), eventTime: p.event_time, isStale: p.is_stale }, eta: eta.data } });
  } catch (e) {
    // Tracking outage must not break the shipment page.
    res.json({ data: { ...base, live: false, trackingUnavailable: true, reason: e.code === 'NOT_FOUND' ? 'No GPS fix yet' : 'Tracking service unavailable' } });
  }
}));

router.get('/vehicles/:id/history', requirePermission('tracking:history'), ah(async (req, res) => {
  const f = parse(z.object({ hours: z.coerce.number().int().min(1).max(72).default(6), includeSuspect: z.enum(['true', 'false']).default('false') }), req.query);
  const v = await one('SELECT id FROM vehicles WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenantId]);
  if (!v) throw notFound('Vehicle');
  await audit(req, 'tracking.history_access', 'vehicle', v.id, { hours: f.hours }); // sensitive-data access trail
  res.json(await tracking.history(req.user.tenantId, v.id, new URLSearchParams(f).toString()));
}));

router.get('/fleet-report', requirePermission('analytics:read'), ah(async (req, res) => {
  res.json(await tracking.report(req.user.tenantId));
}));

const gpsSchema = z.object({
  eventId: z.string().min(8).max(100), lat: z.number(), lng: z.number(),
  speedKmh: z.number().min(0).optional(), heading: z.number().min(0).max(360).optional(), eventTime: z.string().datetime({ offset: true }),
});

// Driver app GPS: a driver may only report for the vehicle on their active assignment.
router.post('/events', requirePermission('delivery:complete'), ah(async (req, res) => {
  const { events } = parse(z.object({ events: z.array(gpsSchema).min(1).max(100) }), req.body);
  const a = await activeVehicleForDriver(req.user.driverId);
  if (!a) throw forbidden('No active assignment');
  const out = await tracking.ingest(events.map((e) => ({ ...e, vehicleId: a.vehicle_id, tenantId: req.user.tenantId })));
  res.status(202).json(out);
}));
