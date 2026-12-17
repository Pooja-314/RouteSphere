import express from 'express';
import { z } from 'zod';
import { cancelAssignment, createAssignment } from '../domain/dispatch.js';
import { audit } from '../lib/audit.js';
import { many, one, tx } from '../lib/db.js';
import { notFound } from '../lib/errors.js';
import { ah, pageQuery, paged, parse } from '../lib/http.js';
import { idempotent } from '../lib/idempotency.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();

function scope(user, params) {
  params.push(user.tenantId);
  let w = `a.tenant_id=$${params.length}`;
  if (user.role === 'DRIVER') { params.push(user.driverId); w += ` AND a.driver_id=$${params.length}`; }
  return w;
}

router.get('/assignments', requirePermission('dispatch:read'), ah(async (req, res) => {
  const f = parse(pageQuery.extend({ status: z.enum(['ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional() }), req.query);
  const params = [];
  let where = scope(req.user, params);
  if (f.status) { params.push(f.status); where += ` AND a.status=$${params.length}`; }
  const total = (await one(`SELECT count(*)::int n FROM dispatch_assignments a WHERE ${where}`, params)).n;
  params.push(f.pageSize, (f.page - 1) * f.pageSize);
  const rows = await many(`SELECT a.*, d.name AS driver_name, v.plate, v.capacity_kg,
      (SELECT count(*)::int FROM shipments s WHERE s.assignment_id=a.id) AS shipment_count
    FROM dispatch_assignments a JOIN drivers d ON d.id=a.driver_id JOIN vehicles v ON v.id=a.vehicle_id
    WHERE ${where} ORDER BY a.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  res.json(paged(rows, total, f));
}));

router.get('/assignments/:id', requirePermission('dispatch:read'), ah(async (req, res) => {
  const params = [req.params.id];
  const a = await one(`SELECT a.*, d.name AS driver_name, v.plate FROM dispatch_assignments a JOIN drivers d ON d.id=a.driver_id JOIN vehicles v ON v.id=a.vehicle_id WHERE a.id=$1 AND ${scope(req.user, params)}`, params);
  if (!a) throw notFound('Assignment');
  const [shipments, history, route] = await Promise.all([
    many(`SELECT s.id, s.tracking_number, s.status, s.weight_kg, s.priority, s.promised_by,
        (SELECT json_agg(st ORDER BY st.sequence) FROM shipment_stops st WHERE st.shipment_id=s.id) AS stops
      FROM shipments s WHERE s.assignment_id=$1 ORDER BY s.promised_by`, [a.id]),
    many('SELECT h.*, u.name AS actor FROM assignment_history h LEFT JOIN users u ON u.id=h.actor_id WHERE assignment_id=$1 ORDER BY h.id', [a.id]),
    one('SELECT * FROM route_plans WHERE assignment_id=$1 ORDER BY created_at DESC LIMIT 1', [a.id]),
  ]);
  res.json({ data: { ...a, shipments, history, route } });
}));

export const assignSchema = z.object({ driverId: z.string().uuid(), vehicleId: z.string().uuid(), shipmentIds: z.array(z.string().uuid()).min(1).max(50) });

// Idempotency-Key is mandatory: an assignment is a booking and must never be duplicated by a retry.
router.post('/assignments', requirePermission('dispatch:assign'), idempotent(ah(async (req, res) => {
  const b = parse(assignSchema, req.body);
  const a = await tx(async (db) => {
    const out = await createAssignment(db, { tenantId: req.user.tenantId, actorId: req.user.id, ...b });
    await audit(req, 'dispatch.assign', 'assignment', out.id, b, db);
    return out;
  });
  res.status(201).json({ data: a });
}), { required: true }));

router.post('/assignments/:id/cancel', requirePermission('dispatch:assign'), ah(async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
  await tx(async (db) => {
    await cancelAssignment(db, { tenantId: req.user.tenantId, assignmentId: req.params.id, actorId: req.user.id, reason });
    await audit(req, 'dispatch.cancel', 'assignment', req.params.id, { reason }, db);
  });
  res.json({ data: { id: req.params.id, status: 'CANCELLED' } });
}));

// Dispatch board: ready shipments + available drivers/vehicles in one call.
router.get('/board', requirePermission('dispatch:assign'), ah(async (req, res) => {
  const t = req.user.tenantId;
  const [ready, drivers, vehicles] = await Promise.all([
    many(`SELECT s.id, s.tracking_number, s.priority, s.weight_kg, s.promised_by, s.is_delayed,
        (SELECT json_build_object('address', address, 'lat', lat, 'lng', lng) FROM shipment_stops st WHERE st.shipment_id=s.id AND stop_type='DELIVERY' ORDER BY sequence DESC LIMIT 1) AS destination
      FROM shipments s WHERE s.tenant_id=$1 AND s.status='READY_FOR_DISPATCH' AND s.assignment_id IS NULL ORDER BY s.priority DESC, s.promised_by`, [t]),
    many(`SELECT id, name, status, license_expiry FROM drivers WHERE tenant_id=$1 AND status='AVAILABLE' AND license_expiry > now() ORDER BY name`, [t]),
    many(`SELECT id, plate, model, capacity_kg, vehicle_type FROM vehicles WHERE tenant_id=$1 AND status='AVAILABLE' ORDER BY capacity_kg DESC`, [t]),
  ]);
  res.json({ data: { ready, drivers, vehicles } });
}));
