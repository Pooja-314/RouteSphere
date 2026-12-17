import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { detectDelays, markDead, relayOutbox, replayDead, sendNotification, sweepPending } from '../src/jobs/processors.js';
import { many, one, pool, query } from '../src/lib/db.js';
import { resetFlagCache, setFlag } from '../src/lib/flags.js';
import { freshDb } from './helpers.js';

let ids;
beforeAll(async () => { ids = await freshDb(); });
afterAll(async () => { await setFlag('notifications.provider_down', false); await pool.end(); });

describe('transactional outbox relay', () => {
  test('turns events into notifications exactly once, even if relayed twice', async () => {
    const queued = [];
    await query(`INSERT INTO outbox_events(tenant_id, event_type, aggregate_id, payload) VALUES ($1,'shipment.created',$2,$3)`, [ids.t1, ids.A1, { trackingNumber: 'RSTEST1', customerId: ids.U.customer }]);
    const n1 = await relayOutbox(async (id) => queued.push(id));
    const n2 = await relayOutbox(async (id) => queued.push(id));
    expect(n1).toBeGreaterThan(0);
    expect(n2).toBe(0);
    expect(new Set(queued).size).toBe(queued.length);
    expect((await one(`SELECT count(*)::int n FROM outbox_events WHERE status='PENDING'`)).n).toBe(0);
    // Simulate a crash before publish: resetting an event to PENDING must not duplicate notifications.
    await query(`UPDATE outbox_events SET status='PENDING' WHERE id=(SELECT max(id) FROM outbox_events)`);
    expect(await relayOutbox(async () => {})).toBe(0);
  });

  test('pending notifications are re-enqueued by the sweeper', async () => {
    await query(`UPDATE notifications SET created_at = now() - interval '5 minutes' WHERE status='PENDING'`);
    const swept = [];
    expect(await sweepPending(async (id) => swept.push(id))).toBeGreaterThan(0);
  });
});

describe('delayed shipment detection', () => {
  test('flags overdue shipments once and emits one event each', async () => {
    await query(`UPDATE shipments SET is_delayed=false WHERE tenant_id=$1`, [ids.t1]);
    const first = await detectDelays();
    const second = await detectDelays();
    expect(first).toBeGreaterThanOrEqual(3);
    expect(second).toBe(0);
    const ev = await many(`SELECT payload FROM outbox_events WHERE event_type='shipment.delayed'`);
    expect(ev).toHaveLength(first);
    expect((await one(`SELECT count(*)::int n FROM shipments WHERE is_delayed AND status IN ('DELIVERED','CANCELLED')`)).n).toBe(0);
  });

  test('delayed events notify the customer and dispatchers', async () => {
    await relayOutbox(async () => {});
    const kinds = await many(`SELECT DISTINCT u.role FROM notifications n JOIN users u ON u.id=n.user_id WHERE n.kind='SHIPMENT_DELAYED'`);
    expect(kinds.map((k) => k.role).sort()).toEqual(['CUSTOMER', 'DISPATCHER', 'FLEET_ADMIN']);
  });
});

describe('notification retries and dead letters', () => {
  test('provider outage fails the attempt; dead letter after retries; replay recovers; resend is idempotent', async () => {
    const n = await one(`SELECT id FROM notifications WHERE status='PENDING' LIMIT 1`);
    await setFlag('notifications.provider_down', true);
    await expect(sendNotification(n.id)).rejects.toThrow(/unavailable/);
    await expect(sendNotification(n.id)).rejects.toThrow();
    const failed = await one('SELECT status, attempts, last_error FROM notifications WHERE id=$1', [n.id]);
    expect(failed).toMatchObject({ status: 'FAILED', attempts: 2 });
    await markDead('notifications', n.id, 'send', 5, 'simulated 503', { notificationId: n.id });
    expect((await one('SELECT status FROM notifications WHERE id=$1', [n.id])).status).toBe('DEAD');
    expect((await sendNotification(n.id)).skipped).toBe(true); // dead letters are not retried blindly

    await setFlag('notifications.provider_down', false);
    resetFlagCache();
    const requeued = [];
    expect(await replayDead(async (id) => requeued.push(id))).toBe(1);
    expect(requeued).toEqual([n.id]);
    await sendNotification(n.id);
    expect((await one('SELECT status FROM notifications WHERE id=$1', [n.id])).status).toBe('SENT');
    expect((await sendNotification(n.id)).skipped).toBe(true);
  });
});

describe('BullMQ worker end to end', () => {
  test('worker failure path: retries then dead-letters, records the job', async () => {
    process.env.NOTIFY_ATTEMPTS = '2';
    process.env.NOTIFY_BACKOFF_MS = '50';
    const { startWorker, stopWorker, enqueue } = await import('../src/worker.js');
    const { notificationQueue } = await import('../src/jobs/queues.js');
    await notificationQueue().obliterate({ force: true });
    const n = await one(`INSERT INTO notifications(tenant_id, user_id, kind, title, body, dedupe_key) VALUES ($1,$2,'TEST','t','b','worker-e2e-1') RETURNING id`, [ids.t1, ids.U.dispatcher]);
    const ok = await one(`INSERT INTO notifications(tenant_id, user_id, kind, title, body, dedupe_key) VALUES ($1,$2,'TEST','t','b','worker-e2e-2') RETURNING id`, [ids.t1, ids.U.dispatcher]);
    await setFlag('notifications.provider_down', true);
    startWorker();
    await enqueue(n.id);
    const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
    expect(await until(async () => (await one('SELECT status FROM notifications WHERE id=$1', [n.id])).status === 'DEAD')).toBe(true);
    expect(await one(`SELECT status, attempts FROM background_jobs WHERE job_key=$1`, [n.id])).toEqual({ status: 'DEAD', attempts: 2 });
    await setFlag('notifications.provider_down', false);
    resetFlagCache();
    await enqueue(ok.id);
    expect(await until(async () => (await one('SELECT status FROM notifications WHERE id=$1', [ok.id])).status === 'SENT')).toBe(true);
    await stopWorker();
    await notificationQueue().close();
  });
});
