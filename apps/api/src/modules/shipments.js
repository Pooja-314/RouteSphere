import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { loadScopedShipment, outbox, shipmentScope, transitionShipment } from '../domain/shipments.js';
import { maybeCompleteAssignment } from '../domain/dispatch.js';
import { ROLE_SETTABLE } from '../domain/stateMachines.js';
import { buildLabel } from '../integrations/labels.js';
import { geocode } from '../integrations/geocoding.js';
import { audit } from '../lib/audit.js';
import { many, one, tx } from '../lib/db.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { ah, pageQuery, paged, parse, sortClause } from '../lib/http.js';
import { idempotent } from '../lib/idempotency.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();

const STATUSES = ['CREATED', 'AT_WAREHOUSE', 'READY_FOR_DISPATCH', 'ASSIGNED', 'IN_TRANSIT', 'DELIVERED', 'FAILED_DELIVERY', 'CANCELLED'];
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const coordinate = { lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() };

const stopSchema = z.object({
  type: z.enum(['PICKUP', 'DELIVERY']),
  address: z.string().trim().min(3).max(300),
  ...coordinate,
  windowStart: z.coerce.date().optional(),
  windowEnd: z.coerce.date().optional(),
}).refine((s) => !(s.windowStart && s.windowEnd) || s.windowStart < s.windowEnd, { message: 'windowStart must be before windowEnd', path: ['windowEnd'] })
  .refine((s) => (s.lat === undefined) === (s.lng === undefined), { message: 'lat and lng must be provided together', path: ['lat'] });

export const createShipmentSchema = z.object({
  customerId: z.string().uuid().optional(),
  originWarehouseId: z.string().uuid().optional(),
  description: z.string().trim().min(3).max(500),
  weightKg: z.number().positive().max(30000),
  priority: z.enum(PRIORITIES).default('NORMAL'),
  promisedBy: z.coerce.date().refine((d) => d > new Date(), 'promisedBy must be in the future'),
  stops: z.array(stopSchema).min(1).max(20),
}).refine((s) => s.stops.some((x) => x.type === 'DELIVERY'), { message: 'At least one DELIVERY stop is required', path: ['stops'] })
  .refine((s) => { const i = s.stops.findIndex((x) => x.type === 'DELIVERY'); return !s.stops.slice(i).some((x) => x.type === 'PICKUP'); },
    { message: 'PICKUP stops must come before DELIVERY stops', path: ['stops'] });

const listQuery = pageQuery.extend({
  status: z.enum(STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  delayed: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.string().optional(),
});

router.get('/', requirePermission('shipment:read'), ah(async (req, res) => {
  const f = parse(listQuery, req.query);
  const params = [];
  const where = [shipmentScope(req.user, params)];
  if (f.status) { params.push(f.status); where.push(`s.status = $${params.length}`); }
  if (f.priority) { params.push(f.priority); where.push(`s.priority = $${params.length}`); }
  if (f.delayed) { params.push(f.delayed === 'true'); where.push(`s.is_delayed = $${params.length}`); }
  if (f.q) { params.push(`%${f.q}%`); where.push(`(s.tracking_number ILIKE $${params.length} OR s.description ILIKE $${params.length})`); }
  const order = sortClause(f.sort, { createdAt: 's.created_at', promisedBy: 's.promised_by', priority: 's.priority', weightKg: 's.weight_kg' }, 's.created_at DESC');
  const total = (await one(`SELECT count(*)::int AS n FROM shipments s WHERE ${where.join(' AND ')}`, params)).n;
  params.push(f.pageSize, (f.page - 1) * f.pageSize);
  const rows = await many(
    `SELECT s.id, s.tracking_number, s.status, s.priority, s.description, s.weight_kg, s.promised_by, s.is_delayed, s.created_at, s.delivered_at, s.assignment_id,
            u.name AS customer_name,
            (SELECT address FROM shipment_stops st WHERE st.shipment_id = s.id AND st.stop_type='DELIVERY' ORDER BY sequence DESC LIMIT 1) AS destination
       FROM shipments s JOIN users u ON u.id = s.customer_id
      WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  res.json(paged(rows, total, f));
}));

router.get('/:id', requirePermission('shipment:read'), ah(async (req, res) => {
  const s = await loadScopedShipment({ one }, req.user, req.params.id);
  const [stops, history, assignment, proof, scans, customer] = await Promise.all([
    many('SELECT id, sequence, stop_type, address, lat, lng, window_start, window_end, status, arrived_at FROM shipment_stops WHERE shipment_id=$1 ORDER BY sequence', [s.id]),
    many('SELECT h.from_status, h.to_status, h.reason, h.created_at, u.name AS actor FROM shipment_status_history h LEFT JOIN users u ON u.id=h.actor_id WHERE shipment_id=$1 ORDER BY h.id', [s.id]),
    s.assignment_id ? one(`SELECT a.id, a.status, a.vehicle_id, v.plate, d.name AS driver_name FROM dispatch_assignments a JOIN vehicles v ON v.id=a.vehicle_id JOIN drivers d ON d.id=a.driver_id WHERE a.id=$1`, [s.assignment_id]) : null,
    one('SELECT recipient_name, file_name, file_mime, file_sha256, delivered_at FROM delivery_proofs WHERE shipment_id=$1', [s.id]),
    many('SELECT p.scan_type, p.barcode, p.created_at, w.name AS warehouse FROM package_scans p JOIN warehouses w ON w.id=p.warehouse_id WHERE shipment_id=$1 ORDER BY p.id', [s.id]),
    one('SELECT id, name FROM users WHERE id=$1', [s.customer_id]),
  ]);
  res.json({ data: { ...s, customer, stops, history, assignment, proof, scans } });
}));

async function createShipment(req, res) {
  const body = parse(createShipmentSchema, req.body);
  const u = req.user;
  let customerId = body.customerId;
  if (u.role === 'CUSTOMER') {
    if (customerId && customerId !== u.id) throw forbidden('Customers can only create their own shipments');
    customerId = u.id;
  } else if (!customerId) throw badRequest('customerId is required');
  const stops = body.stops.map((s, i) => {
    const point = s.lat !== undefined ? { lat: s.lat, lng: s.lng } : geocode(s.address);
    if (!point) throw badRequest(`Could not geocode stop ${i + 1}`);
    return { ...s, ...point, sequence: i + 1 };
  });
  const created = await tx(async (db) => {
    const cust = await db.one(`SELECT id FROM users WHERE id=$1 AND tenant_id=$2 AND role='CUSTOMER'`, [customerId, u.tenantId]);
    if (!cust) throw badRequest('Unknown customer');
    if (body.originWarehouseId && !(await db.one('SELECT 1 FROM warehouses WHERE id=$1 AND tenant_id=$2', [body.originWarehouseId, u.tenantId]))) throw badRequest('Unknown warehouse');
    const tracking = `RS${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const s = await db.one(
      `INSERT INTO shipments(tenant_id, tracking_number, customer_id, origin_warehouse_id, priority, description, weight_kg, promised_by, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [u.tenantId, tracking, customerId, body.originWarehouseId ?? null, body.priority, body.description, body.weightKg, body.promisedBy, u.id]);
    for (const st of stops) {
      await db.query(`INSERT INTO shipment_stops(shipment_id, sequence, stop_type, address, lat, lng, window_start, window_end) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [s.id, st.sequence, st.type, st.address, st.lat, st.lng, st.windowStart ?? null, st.windowEnd ?? null]);
    }
    await db.query('INSERT INTO shipment_status_history(shipment_id, to_status, actor_id, reason) VALUES ($1,$2,$3,$4)', [s.id, 'CREATED', u.id, 'Shipment created']);
    await outbox(db, u.tenantId, 'shipment.created', s.id, { trackingNumber: tracking, customerId });
    await audit(req, 'shipment.create', 'shipment', s.id, { priority: body.priority }, db);
    return s;
  });
  res.status(201).json({ data: created });
}
router.post('/', requirePermission('shipment:create'), idempotent(ah(createShipment)));

router.patch('/:id/status', requirePermission('shipment:update'), ah(async (req, res) => {
  const body = parse(z.object({ status: z.enum(STATUSES), reason: z.string().trim().max(300).optional(), version: z.number().int().optional() }), req.body);
  if (!ROLE_SETTABLE[req.user.role].includes(body.status)) throw forbidden(`Your role cannot set status ${body.status}`);
  const updated = await tx(async (db) => {
    const s = await loadScopedShipment(db, req.user, req.params.id, { lock: true });
    if (body.version !== undefined && body.version !== s.version) throw conflict('STALE_VERSION', 'Shipment was modified; reload and retry');
    if (body.status === 'IN_TRANSIT' && s.assignment_id) {
      await db.query(`UPDATE dispatch_assignments SET status='IN_PROGRESS', started_at=coalesce(started_at, now()) WHERE id=$1 AND status='ASSIGNED'`, [s.assignment_id]);
    }
    if (s.status === 'ASSIGNED' && body.status === 'READY_FOR_DISPATCH') throw conflict('USE_DISPATCH_CANCEL', 'Cancel the assignment to release an assigned shipment');
    const out = await transitionShipment(db, s, body.status, req.user.id, body.reason, body.status === 'READY_FOR_DISPATCH' ? { assignment_id: null } : {});
    if (body.status === 'FAILED_DELIVERY') await maybeCompleteAssignment(db, s.assignment_id, req.user.id);
    await audit(req, 'shipment.status', 'shipment', s.id, { from: s.status, to: body.status }, db);
    return out;
  });
  res.json({ data: updated });
}));

router.post('/:id/cancel', requirePermission('shipment:cancel'), ah(async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
  const updated = await tx(async (db) => {
    const s = await loadScopedShipment(db, req.user, req.params.id, { lock: true });
    const out = await transitionShipment(db, s, 'CANCELLED', req.user.id, reason, { cancelled_at: new Date(), cancel_reason: reason });
    await audit(req, 'shipment.cancel', 'shipment', s.id, { reason }, db);
    return out;
  });
  res.json({ data: updated });
}));

router.get('/:id/label', requirePermission('shipment:read'), ah(async (req, res) => {
  const s = await loadScopedShipment({ one }, req.user, req.params.id);
  const stops = await many('SELECT stop_type, address FROM shipment_stops WHERE shipment_id=$1 ORDER BY sequence', [s.id]);
  res.json({ data: buildLabel(s, stops) });
}));

router.get('/track/:trackingNumber', requirePermission('shipment:read'), ah(async (req, res) => {
  const params = [req.params.trackingNumber];
  const s = await one(`SELECT s.id FROM shipments s WHERE s.tracking_number=$1 AND ${shipmentScope(req.user, params)}`, params);
  if (!s) throw notFound('Shipment');
  res.json({ data: { id: s.id } });
}));
