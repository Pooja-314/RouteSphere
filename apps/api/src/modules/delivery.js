import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { maybeCompleteAssignment } from '../domain/dispatch.js';
import { loadScopedShipment, transitionShipment } from '../domain/shipments.js';
import { audit } from '../lib/audit.js';
import { one, tx } from '../lib/db.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { ah, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

// Trust file content, not the client-declared type.
export function sniffMime(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 5 && buf.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  return null;
}

router.post('/:shipmentId', requirePermission('delivery:complete'), upload.single('proof'), ah(async (req, res) => {
  const b = parse(z.object({ recipientName: z.string().trim().min(2).max(100), notes: z.string().trim().max(500).optional() }), req.body);
  if (!req.file) throw badRequest('Proof-of-delivery file is required (field "proof")');
  const mime = sniffMime(req.file.buffer);
  if (!mime) throw new AppError(415, 'UNSUPPORTED_FILE', 'Proof must be a JPEG, PNG or PDF file');
  const safeName = req.file.originalname.replace(/[^\w.-]/g, '_').slice(0, 100) || 'proof';
  const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
  const result = await tx(async (db) => {
    const s = await loadScopedShipment(db, req.user, req.params.shipmentId, { lock: true });
    if (s.status === 'DELIVERED') throw conflict('ALREADY_DELIVERED', 'Shipment is already delivered');
    if (s.status !== 'IN_TRANSIT') throw conflict('INVALID_TRANSITION', `Shipment must be IN_TRANSIT to deliver (is ${s.status})`);
    await db.query(`INSERT INTO delivery_proofs(shipment_id, recipient_name, notes, file_name, file_mime, file_sha256, file_data, captured_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [s.id, b.recipientName, b.notes ?? null, safeName, mime, sha256, req.file.buffer, req.user.id]);
    const out = await transitionShipment(db, s, 'DELIVERED', req.user.id, `Delivered to ${b.recipientName}`, { delivered_at: new Date() });
    await db.query(`UPDATE shipment_stops SET status='COMPLETED', arrived_at=coalesce(arrived_at, now()) WHERE shipment_id=$1`, [s.id]);
    await maybeCompleteAssignment(db, s.assignment_id, req.user.id);
    await audit(req, 'delivery.complete', 'shipment', s.id, { sha256 }, db);
    return out;
  });
  res.status(201).json({ data: { shipment: result, proof: { recipientName: b.recipientName, fileName: safeName, mime, sha256 } } });
}));

router.get('/:shipmentId/proof', requirePermission('shipment:read'), ah(async (req, res) => {
  const s = await loadScopedShipment({ one }, req.user, req.params.shipmentId);
  const p = await one('SELECT file_name, file_mime, file_data FROM delivery_proofs WHERE shipment_id=$1', [s.id]);
  if (!p) throw notFound('Proof of delivery');
  res.set({ 'Content-Type': p.file_mime, 'Content-Disposition': `inline; filename="${p.file_name}"`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
  res.send(p.file_data);
}));
