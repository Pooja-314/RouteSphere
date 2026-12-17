import express from 'express';
import { z } from 'zod';
import { loadScopedShipment, transitionShipment } from '../domain/shipments.js';
import { audit } from '../lib/audit.js';
import { many, one, tx } from '../lib/db.js';
import { conflict, notFound } from '../lib/errors.js';
import { ah, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();

router.get('/', requirePermission('warehouse:read'), ah(async (req, res) => {
  const rows = await many(`SELECT w.*,
      (SELECT count(*)::int FROM shipments s WHERE s.origin_warehouse_id=w.id AND s.status='AT_WAREHOUSE') AS at_warehouse,
      (SELECT count(*)::int FROM shipments s WHERE s.origin_warehouse_id=w.id AND s.status='READY_FOR_DISPATCH') AS ready_for_dispatch,
      (SELECT count(*)::int FROM package_scans p WHERE p.warehouse_id=w.id AND p.created_at > now() - interval '24 hours') AS scans_24h
    FROM warehouses w WHERE w.tenant_id=$1 ORDER BY w.code`, [req.user.tenantId]);
  res.json({ data: rows });
}));

router.post('/', requirePermission('warehouse:manage'), ah(async (req, res) => {
  const b = parse(z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,10}$/), name: z.string().trim().min(2).max(100), address: z.string().trim().min(3).max(300), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }), req.body);
  const w = await one('INSERT INTO warehouses(tenant_id, code, name, address, lat, lng) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [req.user.tenantId, b.code, b.name, b.address, b.lat, b.lng]);
  await audit(req, 'warehouse.create', 'warehouse', w.id);
  res.status(201).json({ data: w });
}));

router.get('/:id/activity', requirePermission('warehouse:read'), ah(async (req, res) => {
  const w = await one('SELECT id FROM warehouses WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenantId]);
  if (!w) throw notFound('Warehouse');
  const [scans, queue] = await Promise.all([
    many(`SELECT p.id, p.scan_type, p.barcode, p.created_at, s.tracking_number, u.name AS scanned_by FROM package_scans p JOIN shipments s ON s.id=p.shipment_id JOIN users u ON u.id=p.scanned_by WHERE p.warehouse_id=$1 ORDER BY p.id DESC LIMIT 50`, [w.id]),
    many(`SELECT id, tracking_number, status, priority, weight_kg, promised_by FROM shipments WHERE origin_warehouse_id=$1 AND status IN ('CREATED','AT_WAREHOUSE','READY_FOR_DISPATCH') ORDER BY priority DESC, promised_by LIMIT 100`, [w.id]),
  ]);
  res.json({ data: { scans, queue } });
}));

// Simulated barcode scan. INTAKE moves CREATED -> AT_WAREHOUSE, SORTED marks READY_FOR_DISPATCH,
// LOADED is only valid once the shipment is ASSIGNED. Re-scanning is idempotent.
router.post('/:id/scans', requirePermission('warehouse:operate'), ah(async (req, res) => {
  const b = parse(z.object({ barcode: z.string().trim().min(4).max(40), scanType: z.enum(['INTAKE', 'SORTED', 'LOADED']) }), req.body);
  const out = await tx(async (db) => {
    const w = await db.one('SELECT id FROM warehouses WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenantId]);
    if (!w) throw notFound('Warehouse');
    const ref = await db.one('SELECT id FROM shipments WHERE tracking_number=$1 AND tenant_id=$2', [b.barcode, req.user.tenantId]);
    if (!ref) throw notFound('Shipment for barcode');
    let s = await loadScopedShipment(db, req.user, ref.id, { lock: true });
    const dup = await db.one('SELECT id FROM package_scans WHERE shipment_id=$1 AND scan_type=$2', [s.id, b.scanType]);
    if (dup) return { duplicate: true, shipment: s };
    if (b.scanType === 'INTAKE') {
      if (s.status !== 'CREATED') throw conflict('INVALID_SCAN', `Cannot intake a ${s.status} shipment`);
      s = await transitionShipment(db, s, 'AT_WAREHOUSE', req.user.id, `Intake scan at warehouse`, { origin_warehouse_id: w.id });
    } else if (b.scanType === 'SORTED') {
      if (s.status !== 'AT_WAREHOUSE') throw conflict('INVALID_SCAN', 'Package must be taken in before sorting');
      s = await transitionShipment(db, s, 'READY_FOR_DISPATCH', req.user.id, 'Sorted and ready for dispatch');
    } else if (s.status !== 'ASSIGNED') throw conflict('INVALID_SCAN', 'Only assigned shipments can be loaded');
    await db.query('INSERT INTO package_scans(shipment_id, warehouse_id, scan_type, barcode, scanned_by) VALUES ($1,$2,$3,$4,$5)', [s.id, w.id, b.scanType, b.barcode, req.user.id]);
    await audit(req, 'warehouse.scan', 'shipment', s.id, { scanType: b.scanType }, db);
    return { duplicate: false, shipment: s };
  });
  res.status(out.duplicate ? 200 : 201).json({ data: out });
}));
