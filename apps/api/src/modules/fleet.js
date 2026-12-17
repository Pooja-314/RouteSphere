import express from 'express';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { many, one, query } from '../lib/db.js';
import { conflict, notFound } from '../lib/errors.js';
import { ah, pageQuery, paged, parse, sortClause } from '../lib/http.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();
const VSTATUS = ['AVAILABLE', 'IN_USE', 'MAINTENANCE', 'RETIRED'];

const vehicleSchema = z.object({
  plate: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{4,15}$/, 'Plate must be 4-15 letters, digits or dashes'),
  model: z.string().trim().min(2).max(100),
  vehicleType: z.enum(['VAN', 'TRUCK', 'BIKE', 'PICKUP']),
  capacityKg: z.number().positive().max(40000),
  fuelType: z.enum(['DIESEL', 'PETROL', 'CNG', 'ELECTRIC']).default('DIESEL'),
  odometerKm: z.number().min(0).default(0),
});

async function vehicleInTenant(req, id) {
  const v = await one('SELECT * FROM vehicles WHERE id=$1 AND tenant_id=$2', [id, req.user.tenantId]);
  if (!v) throw notFound('Vehicle');
  return v;
}

router.get('/vehicles', requirePermission('fleet:read'), ah(async (req, res) => {
  const f = parse(pageQuery.extend({ status: z.enum(VSTATUS).optional(), q: z.string().max(50).optional(), sort: z.string().optional() }), req.query);
  const params = [req.user.tenantId];
  const where = ['v.tenant_id=$1'];
  if (f.status) { params.push(f.status); where.push(`v.status=$${params.length}`); }
  if (f.q) { params.push(`%${f.q}%`); where.push(`(v.plate ILIKE $${params.length} OR v.model ILIKE $${params.length})`); }
  const order = sortClause(f.sort, { plate: 'v.plate', capacityKg: 'v.capacity_kg', createdAt: 'v.created_at' }, 'v.plate ASC');
  const total = (await one(`SELECT count(*)::int n FROM vehicles v WHERE ${where.join(' AND ')}`, params)).n;
  params.push(f.pageSize, (f.page - 1) * f.pageSize);
  const rows = await many(`SELECT v.*, (SELECT min(scheduled_for) FROM maintenance_records m WHERE m.vehicle_id=v.id AND m.status='SCHEDULED') AS next_maintenance
    FROM vehicles v WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  res.json(paged(rows, total, f));
}));

router.get('/vehicles/:id', requirePermission('fleet:read'), ah(async (req, res) => {
  const v = await vehicleInTenant(req, req.params.id);
  const [fuel, maintenance, assignments] = await Promise.all([
    many('SELECT * FROM fuel_records WHERE vehicle_id=$1 ORDER BY recorded_at DESC LIMIT 20', [v.id]),
    many('SELECT * FROM maintenance_records WHERE vehicle_id=$1 ORDER BY scheduled_for DESC LIMIT 20', [v.id]),
    many('SELECT a.id, a.status, a.created_at, d.name AS driver_name FROM dispatch_assignments a JOIN drivers d ON d.id=a.driver_id WHERE a.vehicle_id=$1 ORDER BY a.created_at DESC LIMIT 20', [v.id]),
  ]);
  res.json({ data: { ...v, fuel, maintenance, assignments } });
}));

router.post('/vehicles', requirePermission('fleet:manage'), ah(async (req, res) => {
  const b = parse(vehicleSchema, req.body);
  const v = await one(`INSERT INTO vehicles(tenant_id, plate, model, vehicle_type, capacity_kg, fuel_type, odometer_km) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [req.user.tenantId, b.plate, b.model, b.vehicleType, b.capacityKg, b.fuelType, b.odometerKm]);
  await audit(req, 'vehicle.create', 'vehicle', v.id, { plate: b.plate });
  res.status(201).json({ data: v });
}));

router.patch('/vehicles/:id', requirePermission('fleet:manage'), ah(async (req, res) => {
  const b = parse(z.object({ model: z.string().trim().min(2).max(100).optional(), capacityKg: z.number().positive().max(40000).optional(), status: z.enum(['AVAILABLE', 'MAINTENANCE', 'RETIRED']).optional() }), req.body);
  const v = await vehicleInTenant(req, req.params.id);
  if (b.status && v.status === 'IN_USE') throw conflict('VEHICLE_IN_USE', 'Vehicle has an active assignment');
  const out = await one(`UPDATE vehicles SET model=coalesce($2,model), capacity_kg=coalesce($3,capacity_kg), status=coalesce($4::vehicle_status,status) WHERE id=$1 RETURNING *`,
    [v.id, b.model ?? null, b.capacityKg ?? null, b.status ?? null]);
  await audit(req, 'vehicle.update', 'vehicle', v.id, b);
  res.json({ data: out });
}));

router.post('/vehicles/:id/fuel', requirePermission('fleet:manage'), ah(async (req, res) => {
  const b = parse(z.object({ liters: z.number().positive().max(1000), cost: z.number().min(0).max(1e6), odometerKm: z.number().min(0) }), req.body);
  const v = await vehicleInTenant(req, req.params.id);
  if (b.odometerKm < Number(v.odometer_km)) throw conflict('ODOMETER_DECREASE', 'Odometer reading cannot go backwards');
  const row = await one('INSERT INTO fuel_records(vehicle_id, liters, cost, odometer_km) VALUES ($1,$2,$3,$4) RETURNING *', [v.id, b.liters, b.cost, b.odometerKm]);
  await query('UPDATE vehicles SET odometer_km=$2 WHERE id=$1', [v.id, b.odometerKm]);
  res.status(201).json({ data: row });
}));

// Maintenance
router.get('/maintenance', requirePermission('maintenance:read'), ah(async (req, res) => {
  const f = parse(pageQuery.extend({ status: z.enum(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional() }), req.query);
  const params = [req.user.tenantId];
  let where = 'v.tenant_id=$1';
  if (f.status) { params.push(f.status); where += ` AND m.status=$${params.length}`; }
  const total = (await one(`SELECT count(*)::int n FROM maintenance_records m JOIN vehicles v ON v.id=m.vehicle_id WHERE ${where}`, params)).n;
  params.push(f.pageSize, (f.page - 1) * f.pageSize);
  const rows = await many(`SELECT m.*, v.plate FROM maintenance_records m JOIN vehicles v ON v.id=m.vehicle_id WHERE ${where} ORDER BY m.scheduled_for DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  res.json(paged(rows, total, f));
}));

router.post('/maintenance', requirePermission('maintenance:manage'), ah(async (req, res) => {
  const b = parse(z.object({ vehicleId: z.string().uuid(), maintenanceType: z.enum(['SERVICE', 'REPAIR', 'INSPECTION', 'TYRES']), description: z.string().trim().min(3).max(500), scheduledFor: z.coerce.date() }), req.body);
  await vehicleInTenant(req, b.vehicleId);
  const row = await one('INSERT INTO maintenance_records(vehicle_id, maintenance_type, description, scheduled_for) VALUES ($1,$2,$3,$4) RETURNING *', [b.vehicleId, b.maintenanceType, b.description, b.scheduledFor]);
  await audit(req, 'maintenance.schedule', 'vehicle', b.vehicleId, { id: row.id });
  res.status(201).json({ data: row });
}));

router.patch('/maintenance/:id', requirePermission('maintenance:manage'), ah(async (req, res) => {
  const b = parse(z.object({ status: z.enum(['IN_PROGRESS', 'COMPLETED', 'CANCELLED']), cost: z.number().min(0).optional() }), req.body);
  const m = await one('SELECT m.*, v.status AS vehicle_status FROM maintenance_records m JOIN vehicles v ON v.id=m.vehicle_id WHERE m.id=$1 AND v.tenant_id=$2', [req.params.id, req.user.tenantId]);
  if (!m) throw notFound('Maintenance record');
  if (['COMPLETED', 'CANCELLED'].includes(m.status)) throw conflict('INVALID_TRANSITION', `Record is already ${m.status}`);
  if (b.status === 'IN_PROGRESS' && m.vehicle_status === 'IN_USE') throw conflict('VEHICLE_IN_USE', 'Vehicle is on an active assignment');
  const row = await one(`UPDATE maintenance_records SET status=$2, cost=coalesce($3,cost), completed_at=CASE WHEN $2='COMPLETED' THEN now() END WHERE id=$1 RETURNING *`, [m.id, b.status, b.cost ?? null]);
  if (b.status === 'IN_PROGRESS') await query(`UPDATE vehicles SET status='MAINTENANCE' WHERE id=$1`, [m.vehicle_id]);
  if (b.status !== 'IN_PROGRESS' && m.vehicle_status === 'MAINTENANCE') await query(`UPDATE vehicles SET status='AVAILABLE' WHERE id=$1`, [m.vehicle_id]);
  await audit(req, 'maintenance.update', 'vehicle', m.vehicle_id, { id: m.id, status: b.status });
  res.json({ data: row });
}));
