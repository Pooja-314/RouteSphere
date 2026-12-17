import express from 'express';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { many, one } from '../lib/db.js';
import { notFound } from '../lib/errors.js';
import { ah, pageQuery, paged, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();

// Phone and licence are minimised outside admin/dispatch roles (route-level permission already excludes others).
const mask = (s) => (s ? `${'*'.repeat(Math.max(0, s.length - 4))}${s.slice(-4)}` : s);

router.get('/', requirePermission('driver:read'), ah(async (req, res) => {
  const f = parse(pageQuery.extend({ status: z.enum(['AVAILABLE', 'ON_DUTY', 'OFF_DUTY']).optional(), q: z.string().max(50).optional() }), req.query);
  const params = [req.user.tenantId];
  const where = ['d.tenant_id=$1'];
  if (f.status) { params.push(f.status); where.push(`d.status=$${params.length}`); }
  if (f.q) { params.push(`%${f.q}%`); where.push(`d.name ILIKE $${params.length}`); }
  const total = (await one(`SELECT count(*)::int n FROM drivers d WHERE ${where.join(' AND ')}`, params)).n;
  params.push(f.pageSize, (f.page - 1) * f.pageSize);
  const rows = await many(`SELECT d.*,
      (SELECT count(*)::int FROM dispatch_assignments a WHERE a.driver_id=d.id AND a.created_at > now() - interval '7 days') AS assignments_7d,
      (SELECT count(*)::int FROM shipments s JOIN dispatch_assignments a ON a.id=s.assignment_id WHERE a.driver_id=d.id AND a.status IN ('ASSIGNED','IN_PROGRESS')) AS active_shipments
    FROM drivers d WHERE ${where.join(' AND ')} ORDER BY d.name LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  res.json(paged(rows.map((r) => ({ ...r, license_number: req.user.role === 'FLEET_ADMIN' ? r.license_number : mask(r.license_number), phone: mask(r.phone) })), total, f));
}));

router.get('/:id', requirePermission('driver:read'), ah(async (req, res) => {
  const d = await one('SELECT * FROM drivers WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenantId]);
  if (!d) throw notFound('Driver');
  const history = await many(`SELECT a.id, a.status, a.created_at, a.completed_at, v.plate, (SELECT count(*)::int FROM shipments s WHERE s.assignment_id=a.id) AS shipments
    FROM dispatch_assignments a JOIN vehicles v ON v.id=a.vehicle_id WHERE a.driver_id=$1 ORDER BY a.created_at DESC LIMIT 30`, [d.id]);
  res.json({ data: { ...d, license_number: req.user.role === 'FLEET_ADMIN' ? d.license_number : mask(d.license_number), history } });
}));

router.post('/', requirePermission('driver:manage'), ah(async (req, res) => {
  const b = parse(z.object({
    name: z.string().trim().min(2).max(100), phone: z.string().regex(/^\+?[0-9]{10,15}$/),
    licenseNumber: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{6,20}$/), licenseExpiry: z.coerce.date().refine((d) => d > new Date(), 'Licence is expired'),
  }), req.body);
  const d = await one('INSERT INTO drivers(tenant_id, name, phone, license_number, license_expiry) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.user.tenantId, b.name, b.phone, b.licenseNumber, b.licenseExpiry]);
  await audit(req, 'driver.create', 'driver', d.id);
  res.status(201).json({ data: d });
}));

router.patch('/:id', requirePermission('driver:manage'), ah(async (req, res) => {
  const b = parse(z.object({ status: z.enum(['AVAILABLE', 'OFF_DUTY']) }), req.body);
  const d = await one(`UPDATE drivers SET status=$3 WHERE id=$1 AND tenant_id=$2 AND NOT EXISTS
      (SELECT 1 FROM dispatch_assignments a WHERE a.driver_id=$1 AND a.status IN ('ASSIGNED','IN_PROGRESS')) RETURNING *`, [req.params.id, req.user.tenantId, b.status]);
  if (!d) throw notFound('Driver (or driver has an active assignment)');
  await audit(req, 'driver.status', 'driver', d.id, b);
  res.json({ data: d });
}));
