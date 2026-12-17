import express from 'express';
import { replayDead } from '../jobs/processors.js';
import { queueStats } from '../jobs/queues.js';
import { enqueue } from '../worker.js';
import { audit } from '../lib/audit.js';
import { many, one, pool } from '../lib/db.js';
import { ah } from '../lib/http.js';
import { snapshot } from '../lib/metrics.js';
import { redis } from '../lib/redis.js';
import { authenticate, requirePermission } from '../middleware/core.js';

export const router = express.Router();

router.get('/health', (_req, res) => res.json({ status: 'ok', service: 'api', uptimeSec: Math.round(process.uptime()) }));

router.get('/ready', ah(async (_req, res) => {
  const checks = {};
  try { await pool.query('SELECT 1'); checks.database = 'ok'; } catch { checks.database = 'down'; }
  try { await Promise.race([redis().ping(), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 1000))]); checks.redis = 'ok'; } catch { checks.redis = 'down'; }
  // Redis is needed for async notifications only; the API keeps serving without it.
  const ready = checks.database === 'ok';
  res.status(ready ? 200 : 503).json({ status: ready ? (checks.redis === 'ok' ? 'ready' : 'degraded') : 'not_ready', checks });
}));

router.get('/metrics', authenticate, requirePermission('settings:manage'), ah(async (req, res) => {
  const [jobs, outbox, notif] = await Promise.all([
    queueStats(),
    one(`SELECT count(*) FILTER (WHERE status='PENDING')::int pending, count(*) FILTER (WHERE status='FAILED')::int failed FROM outbox_events`),
    many(`SELECT status, count(*)::int n FROM notifications WHERE tenant_id=$1 GROUP BY status`, [req.user.tenantId]),
  ]);
  res.json({ data: { http: snapshot(), queue: jobs, outbox, notifications: notif, deadJobs: await many(`SELECT queue, job_key, attempts, last_error, updated_at FROM background_jobs WHERE status='DEAD' ORDER BY updated_at DESC LIMIT 20`) } });
}));

router.post('/jobs/replay-dead', authenticate, requirePermission('settings:manage'), ah(async (req, res) => {
  const n = await replayDead(enqueue);
  await audit(req, 'jobs.replay_dead', 'queue', 'notifications', { replayed: n });
  res.json({ data: { replayed: n } });
}));
