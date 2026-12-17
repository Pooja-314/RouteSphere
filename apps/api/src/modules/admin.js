import bcrypt from 'bcryptjs';
import express from 'express';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { many, one, query } from '../lib/db.js';
import { notFound } from '../lib/errors.js';
import { setFlag } from '../lib/flags.js';
import { ah, pageQuery, paged, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();
const ROLES = ['FLEET_ADMIN', 'DISPATCHER', 'DRIVER', 'WAREHOUSE_OPERATOR', 'CUSTOMER'];

router.get('/users', requirePermission('user:manage'), ah(async (req, res) => {
  const f = parse(pageQuery.extend({ role: z.enum(ROLES).optional() }), req.query);
  const params = [req.user.tenantId];
  let where = 'tenant_id=$1';
  if (f.role) { params.push(f.role); where += ` AND role=$${params.length}`; }
  const total = (await one(`SELECT count(*)::int n FROM users WHERE ${where}`, params)).n;
  params.push(f.pageSize, (f.page - 1) * f.pageSize);
  res.json(paged(await many(`SELECT id, email, name, role, is_active, created_at FROM users WHERE ${where} ORDER BY role, name LIMIT $${params.length - 1} OFFSET $${params.length}`, params), total, f));
}));

// Customers are listed for staff creating shipments on their behalf (names only).
router.get('/customers', requirePermission('shipment:create'), ah(async (req, res) => {
  res.json({ data: await many(`SELECT id, name FROM users WHERE tenant_id=$1 AND role='CUSTOMER' AND is_active ORDER BY name`, [req.user.tenantId]) });
}));

router.post('/users', requirePermission('user:manage'), ah(async (req, res) => {
  const b = parse(z.object({ email: z.string().email().toLowerCase(), name: z.string().trim().min(2).max(100), role: z.enum(ROLES), password: z.string().min(10).max(100).regex(/[A-Z]/, 'needs an uppercase letter').regex(/[0-9]/, 'needs a digit') }), req.body);
  const u = await one('INSERT INTO users(tenant_id, email, password_hash, name, role) VALUES ($1,$2,$3,$4,$5) RETURNING id, email, name, role, is_active', [req.user.tenantId, b.email, await bcrypt.hash(b.password, 12), b.name, b.role]);
  await audit(req, 'user.create', 'user', u.id, { role: b.role });
  res.status(201).json({ data: u });
}));

router.patch('/users/:id', requirePermission('user:manage'), ah(async (req, res) => {
  const b = parse(z.object({ isActive: z.boolean().optional(), role: z.enum(ROLES).optional() }), req.body);
  if (req.params.id === req.user.id) throw notFound('User'); // admins cannot lock themselves out
  const u = await one('UPDATE users SET is_active=coalesce($3,is_active), role=coalesce($4::user_role,role) WHERE id=$1 AND tenant_id=$2 RETURNING id, email, name, role, is_active', [req.params.id, req.user.tenantId, b.isActive ?? null, b.role ?? null]);
  if (!u) throw notFound('User');
  if (b.isActive === false || b.role) await query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [u.id]);
  await audit(req, 'user.update', 'user', u.id, b);
  res.json({ data: u });
}));

router.get('/permissions', requirePermission('user:manage'), ah(async (_req, res) => {
  res.json({ data: await many(`SELECT p.key, p.description, coalesce(array_agg(rp.role ORDER BY rp.role) FILTER (WHERE rp.role IS NOT NULL), '{}') AS roles
    FROM permissions p LEFT JOIN role_permissions rp ON rp.permission_id=p.id GROUP BY p.id ORDER BY p.key`) });
}));

router.get('/flags', requirePermission('settings:manage'), ah(async (_req, res) => {
  res.json({ data: await many('SELECT * FROM feature_flags ORDER BY key') });
}));
router.put('/flags/:key', requirePermission('settings:manage'), ah(async (req, res) => {
  const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
  const f = await one('SELECT key FROM feature_flags WHERE key=$1', [req.params.key]);
  if (!f) throw notFound('Flag');
  await setFlag(f.key, enabled);
  await audit(req, 'flag.set', 'feature_flag', f.key, { enabled });
  res.json({ data: { key: f.key, enabled } });
}));

router.get('/audit', requirePermission('audit:read'), ah(async (req, res) => {
  const f = parse(pageQuery, req.query);
  const total = (await one('SELECT count(*)::int n FROM audit_logs WHERE tenant_id=$1', [req.user.tenantId])).n;
  res.json(paged(await many(`SELECT a.id, a.action, a.entity_type, a.entity_id, a.metadata, a.request_id, a.created_at, u.name AS actor FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id
    WHERE a.tenant_id=$1 ORDER BY a.id DESC LIMIT $2 OFFSET $3`, [req.user.tenantId, f.pageSize, (f.page - 1) * f.pageSize]), total, f));
}));
