import express from 'express';
import { many, one } from '../lib/db.js';
import { ah } from '../lib/http.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();

export async function overview(tenantId) {
  const [kpi, byStatus, daily, utilization, workload] = await Promise.all([
    one(`SELECT
        count(*)::int AS total_shipments,
        count(*) FILTER (WHERE status NOT IN ('DELIVERED','CANCELLED'))::int AS open_shipments,
        count(*) FILTER (WHERE is_delayed AND status NOT IN ('DELIVERED','CANCELLED'))::int AS delayed_open,
        count(*) FILTER (WHERE status='DELIVERED')::int AS delivered,
        round(100.0 * count(*) FILTER (WHERE status='DELIVERED' AND delivered_at <= promised_by) / nullif(count(*) FILTER (WHERE status='DELIVERED'),0), 1) AS on_time_rate
      FROM shipments WHERE tenant_id=$1`, [tenantId]),
    many('SELECT status, count(*)::int AS count FROM shipments WHERE tenant_id=$1 GROUP BY status ORDER BY status', [tenantId]),
    many(`SELECT to_char(d, 'YYYY-MM-DD') AS day,
        (SELECT count(*)::int FROM shipments s WHERE s.tenant_id=$1 AND s.created_at::date = d) AS created,
        (SELECT count(*)::int FROM shipments s WHERE s.tenant_id=$1 AND s.delivered_at::date = d) AS delivered
      FROM generate_series(current_date - 13, current_date, interval '1 day') d ORDER BY d`, [tenantId]),
    one(`SELECT count(*)::int AS vehicles, count(*) FILTER (WHERE status='IN_USE')::int AS in_use,
        count(*) FILTER (WHERE status='MAINTENANCE')::int AS maintenance, count(*) FILTER (WHERE status='AVAILABLE')::int AS available
      FROM vehicles WHERE tenant_id=$1 AND status <> 'RETIRED'`, [tenantId]),
    many(`SELECT d.id, d.name, d.status,
        count(s.id) FILTER (WHERE s.status IN ('ASSIGNED','IN_TRANSIT'))::int AS active_shipments,
        count(s.id) FILTER (WHERE s.status='DELIVERED' AND s.delivered_at > now() - interval '7 days')::int AS delivered_7d
      FROM drivers d LEFT JOIN dispatch_assignments a ON a.driver_id=d.id LEFT JOIN shipments s ON s.assignment_id=a.id
      WHERE d.tenant_id=$1 GROUP BY d.id ORDER BY active_shipments DESC, d.name`, [tenantId]),
  ]);
  return { kpi, byStatus, daily, utilization: { ...utilization, rate: utilization.vehicles ? Math.round((100 * utilization.in_use) / utilization.vehicles) : 0 }, workload };
}

router.get('/overview', requirePermission('analytics:read'), ah(async (req, res) => {
  res.json({ data: await overview(req.user.tenantId) });
}));

router.get('/ai-usage', requirePermission('analytics:read'), ah(async (req, res) => {
  res.json({ data: {
    summary: await one(`SELECT count(*)::int AS requests, count(*) FILTER (WHERE status='FAILED')::int AS failures, count(*) FILTER (WHERE status='FALLBACK')::int AS fallbacks,
        count(*) FILTER (WHERE status='BLOCKED')::int AS blocked, coalesce(round(avg(latency_ms)),0)::int AS avg_latency_ms,
        coalesce(percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms),0)::int AS p95_latency_ms,
        coalesce(sum(input_tokens+output_tokens),0)::int AS tokens, coalesce(sum(cost_estimate_usd),0)::float AS cost_usd
      FROM ai_executions WHERE tenant_id=$1 AND created_at > now() - interval '24 hours'`, [req.user.tenantId]),
    tools: await many(`SELECT tool, outcome, count(*)::int AS count FROM agent_tool_calls c JOIN agent_runs r ON r.id=c.run_id WHERE r.tenant_id=$1 GROUP BY tool, outcome ORDER BY tool`, [req.user.tenantId]),
  } });
}));
