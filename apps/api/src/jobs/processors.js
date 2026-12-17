// Pure-ish job logic shared by the worker and tests. Every step is safe to repeat.
import { deliver } from '../integrations/notifier.js';
import { many, one, query, tx } from '../lib/db.js';

const NOTIFY_ON = new Set(['ASSIGNED', 'IN_TRANSIT', 'DELIVERED', 'FAILED_DELIVERY', 'CANCELLED']);

/** Translate one outbox event into notification rows (deduped by event id + recipient). */
async function notificationsFor(db, ev) {
  const p = ev.payload;
  const out = [];
  if (ev.event_type === 'shipment.created') out.push({ userId: p.customerId, kind: 'SHIPMENT_CREATED', title: `Shipment ${p.trackingNumber} created`, body: 'We received your shipment request.' });
  if (ev.event_type === 'shipment.status_changed' && NOTIFY_ON.has(p.to)) out.push({ userId: p.customerId, kind: `SHIPMENT_${p.to}`, title: `Shipment ${p.trackingNumber}: ${p.to.replace(/_/g, ' ').toLowerCase()}`, body: p.reason ?? `Status changed from ${p.from} to ${p.to}.` });
  if (ev.event_type === 'assignment.created' && p.driverUserId) out.push({ userId: p.driverUserId, kind: 'ASSIGNMENT_CREATED', title: 'New assignment', body: `${p.shipmentCount} shipment(s) on ${p.plate}.` });
  if (ev.event_type === 'shipment.delayed') {
    out.push({ userId: p.customerId, kind: 'SHIPMENT_DELAYED', title: `Shipment ${p.trackingNumber} is delayed`, body: 'Your delivery is running late. We are working on it.' });
    for (const d of await db.many(`SELECT id FROM users WHERE tenant_id=$1 AND role IN ('DISPATCHER','FLEET_ADMIN') AND is_active`, [ev.tenant_id])) {
      out.push({ userId: d.id, kind: 'SHIPMENT_DELAYED', title: `Delayed: ${p.trackingNumber}`, body: `Promised by ${p.promisedBy}; status ${p.status}.` });
    }
  }
  return out.filter((n) => n.userId);
}

/** Outbox relay: claim pending events with SKIP LOCKED so several relays can run safely. */
export async function relayOutbox(enqueue, batch = 50) {
  const created = await tx(async (db) => {
    const events = await db.many(`SELECT * FROM outbox_events WHERE status='PENDING' ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`, [batch]);
    const ids = [];
    for (const ev of events) {
      for (const n of await notificationsFor(db, ev)) {
        const row = await db.one(`INSERT INTO notifications(tenant_id, user_id, kind, title, body, dedupe_key) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
          [ev.tenant_id, n.userId, n.kind, n.title, n.body, `${ev.id}:${n.userId}`]);
        if (row) ids.push(row.id);
      }
      await db.query(`UPDATE outbox_events SET status='PUBLISHED', published_at=now(), attempts=attempts+1 WHERE id=$1`, [ev.id]);
    }
    return ids;
  });
  for (const id of created) await enqueue(id);
  return created.length;
}

/** Re-enqueue notifications left PENDING (e.g. Redis was down right after commit). jobId dedupes. */
export async function sweepPending(enqueue) {
  const rows = await many(`SELECT id FROM notifications WHERE status IN ('PENDING','FAILED') AND created_at < now() - interval '1 minute' AND attempts < 5 LIMIT 100`);
  for (const r of rows) await enqueue(r.id);
  return rows.length;
}

export async function sendNotification(id) {
  const n = await one('SELECT * FROM notifications WHERE id=$1', [id]);
  if (!n || n.status === 'SENT' || n.status === 'DEAD') return { skipped: true };
  try {
    const r = await deliver(n);
    await query(`UPDATE notifications SET status='SENT', sent_at=now(), attempts=attempts+1, last_error=NULL WHERE id=$1 AND status <> 'SENT'`, [id]);
    return r;
  } catch (e) {
    await query(`UPDATE notifications SET status='FAILED', attempts=attempts+1, last_error=$2 WHERE id=$1`, [id, e.message.slice(0, 300)]);
    throw e;
  }
}

export async function markDead(queue, jobKey, name, attempts, error, payload) {
  await query(`INSERT INTO background_jobs(queue, job_key, name, status, attempts, last_error, payload) VALUES ($1,$2,$3,'DEAD',$4,$5,$6)
    ON CONFLICT (queue, job_key) DO UPDATE SET status='DEAD', attempts=EXCLUDED.attempts, last_error=EXCLUDED.last_error, updated_at=now()`, [queue, jobKey, name, attempts, error?.slice(0, 500), payload]);
  if (queue === 'notifications') await query(`UPDATE notifications SET status='DEAD' WHERE id=$1`, [payload.notificationId]);
}

/** Controlled recovery: requeue dead notification jobs. */
export async function replayDead(enqueue) {
  const dead = await many(`UPDATE background_jobs SET status='REPLAYED', updated_at=now() WHERE queue='notifications' AND status='DEAD' RETURNING payload`);
  for (const d of dead) {
    await query(`UPDATE notifications SET status='PENDING', attempts=0 WHERE id=$1 AND status='DEAD'`, [d.payload.notificationId]);
    await enqueue(d.payload.notificationId, `replay-${Date.now()}`);
  }
  return dead.length;
}

/** Flag overdue shipments once; the flag makes the scan idempotent. */
export async function detectDelays() {
  return tx(async (db) => {
    const rows = await db.many(`UPDATE shipments SET is_delayed=true, updated_at=now()
      WHERE promised_by < now() AND status NOT IN ('DELIVERED','CANCELLED') AND is_delayed=false
      RETURNING id, tenant_id, tracking_number, customer_id, promised_by, status`);
    for (const s of rows) {
      await db.query('INSERT INTO outbox_events(tenant_id, event_type, aggregate_id, payload) VALUES ($1,$2,$3,$4)',
        [s.tenant_id, 'shipment.delayed', s.id, { trackingNumber: s.tracking_number, customerId: s.customer_id, promisedBy: s.promised_by, status: s.status }]);
    }
    return rows.length;
  });
}
