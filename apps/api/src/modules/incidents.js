import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { startRun } from '../agent/graph.js';
import { tracking } from '../integrations/services.js';
import { audit } from '../lib/audit.js';
import { many, one, query } from '../lib/db.js';
import { conflict, notFound } from '../lib/errors.js';
import { setFlag } from '../lib/flags.js';
import { ah, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();

/** Each scenario: how it is injected, how it is contained, how service is restored. */
export const SCENARIOS = {
  gps_incorrect_position: { severity: 'SEV3', title: 'Vehicle reported an impossible GPS jump', flags: [], containFlags: {} },
  gps_delayed_ingestion: { severity: 'SEV3', title: 'GPS events arriving late / out of order', flags: [], containFlags: {} },
  route_calculation_failure: { severity: 'SEV2', title: 'Routing service failing', flags: ['routing.force_fail'], containFlags: {} },
  queue_backlog: { severity: 'SEV2', title: 'Notification queue backlog', flags: ['worker.pause_notifications'], containFlags: {} },
  notification_outage: { severity: 'SEV2', title: 'Notification provider outage', flags: ['notifications.provider_down'], containFlags: {} },
  ai_provider_outage: { severity: 'SEV2', title: 'AI provider outage', flags: ['ai.provider_down'], containFlags: { 'ai.enabled': false } },
  unsafe_agent_action: { severity: 'SEV1', title: 'Agent proposed an unsafe dispatch action', flags: ['agent.inject_unsafe_proposal'], containFlags: { 'agent.inject_unsafe_proposal': false } },
};

const step = (action, detail) => ({ at: new Date().toISOString(), action, detail });

async function inject(req, scenario) {
  const t = req.user.tenantId;
  const evidence = {};
  for (const f of SCENARIOS[scenario].flags) await setFlag(f, true);
  if (scenario.startsWith('gps_')) {
    const v = await one(`SELECT v.id, p.lat, p.lng FROM vehicles v LEFT JOIN vehicle_positions p ON p.vehicle_id=v.id WHERE v.tenant_id=$1 ORDER BY p.event_time DESC NULLS LAST LIMIT 1`, [t]);
    if (!v) throw conflict('NO_VEHICLE', 'No vehicle to simulate against');
    const base = { lat: v.lat ?? 30.73, lng: v.lng ?? 76.78 };
    const now = Date.now();
    const events = scenario === 'gps_incorrect_position'
      ? [{ eventId: `sim-${crypto.randomUUID()}`, vehicleId: v.id, tenantId: t, lat: base.lat + 5, lng: base.lng + 5, speedKmh: 40, eventTime: new Date(now).toISOString() }]
      : [10, 25, 18].map((mins) => ({ eventId: `sim-${crypto.randomUUID()}`, vehicleId: v.id, tenantId: t, lat: base.lat - 0.01, lng: base.lng - 0.01, speedKmh: 30, eventTime: new Date(now - mins * 60_000).toISOString() }));
    evidence.ingest = await tracking.ingest(events);
    evidence.vehicleId = v.id;
  }
  if (scenario === 'queue_backlog') {
    const u = await one(`SELECT id FROM users WHERE tenant_id=$1 AND role='DISPATCHER' LIMIT 1`, [t]);
    for (let i = 0; i < 20; i++) {
      await query(`INSERT INTO outbox_events(tenant_id, event_type, aggregate_id, payload) VALUES ($1,'shipment.created',$2,$3)`, [t, crypto.randomUUID(), { trackingNumber: `SIM-BACKLOG-${i}`, customerId: u?.id }]);
    }
    evidence.injectedEvents = 20;
  }
  if (scenario === 'unsafe_agent_action') {
    const r = await startRun(req.user, { goal: 'Dispatch all ready shipments (incident simulation)', goalType: 'DISPATCH_READY', idempotencyKey: `incident-${crypto.randomUUID()}` });
    evidence.agentRun = { id: r.run.id, status: r.run.status, error: r.run.error };
  }
  return evidence;
}

router.get('/scenarios', requirePermission('incident:manage'), (_req, res) => res.json({ data: Object.entries(SCENARIOS).map(([key, s]) => ({ key, ...s })) }));

router.get('/', requirePermission('incident:manage'), ah(async (req, res) => {
  res.json({ data: await many('SELECT * FROM incidents WHERE tenant_id=$1 ORDER BY detected_at DESC LIMIT 50', [req.user.tenantId]) });
}));

router.get('/:id', requirePermission('incident:manage'), ah(async (req, res) => {
  const i = await one('SELECT * FROM incidents WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenantId]);
  if (!i) throw notFound('Incident');
  const since = i.detected_at;
  const [ai, gps, notif, audits] = await Promise.all([
    one(`SELECT count(*)::int total, count(*) FILTER (WHERE status IN ('FAILED','FALLBACK'))::int degraded FROM ai_executions WHERE tenant_id=$1 AND created_at >= $2`, [i.tenant_id, since]),
    one(`SELECT count(*) FILTER (WHERE is_suspect)::int suspect, count(*) FILTER (WHERE is_late)::int late FROM gps_events WHERE tenant_id=$1 AND received_at >= $2`, [i.tenant_id, since]),
    one(`SELECT count(*) FILTER (WHERE status IN ('PENDING','FAILED'))::int pending, count(*) FILTER (WHERE status='DEAD')::int dead FROM notifications WHERE tenant_id=$1 AND created_at >= $2`, [i.tenant_id, since]),
    many(`SELECT action, entity_type, entity_id, request_id, created_at FROM audit_logs WHERE tenant_id=$1 AND created_at >= $2 ORDER BY id DESC LIMIT 20`, [i.tenant_id, since]),
  ]);
  res.json({ data: { ...i, evidence: { ai, gps, notifications: notif, recentAudit: audits } } });
}));

router.post('/simulate', requirePermission('incident:manage'), ah(async (req, res) => {
  const { scenario } = parse(z.object({ scenario: z.enum(Object.keys(SCENARIOS)) }), req.body);
  const s = SCENARIOS[scenario];
  const evidence = await inject(req, scenario);
  const timeline = [step('detected', `Simulation injected: ${scenario}`), step('evidence', JSON.stringify(evidence).slice(0, 1000))];
  const row = await one('INSERT INTO incidents(tenant_id, scenario, severity, title, timeline, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [req.user.tenantId, scenario, s.severity, s.title, JSON.stringify(timeline), req.user.id]);
  await audit(req, 'incident.simulate', 'incident', row.id, { scenario });
  res.status(201).json({ data: row });
}));

router.post('/:id/contain', requirePermission('incident:manage'), ah(async (req, res) => {
  const i = await one(`SELECT * FROM incidents WHERE id=$1 AND tenant_id=$2`, [req.params.id, req.user.tenantId]);
  if (!i) throw notFound('Incident');
  if (i.status !== 'OPEN') throw conflict('INVALID_TRANSITION', `Incident is ${i.status}`);
  for (const [k, v] of Object.entries(SCENARIOS[i.scenario].containFlags)) await setFlag(k, v);
  const note = { ai_provider_outage: 'AI copilot disabled via ai.enabled=false; core workflows unaffected', unsafe_agent_action: 'Unsafe proposal injection stopped; pending approvals reviewed',
    route_calculation_failure: 'Fallback nearest-neighbour planner serving single-vehicle plans', notification_outage: 'Retries with backoff running; dead letters retained for replay',
    queue_backlog: 'Backlog monitored; producers unaffected (outbox keeps events durable)', gps_incorrect_position: 'Suspect event quarantined; projection unchanged', gps_delayed_ingestion: 'Late events stored in history; projection not regressed' }[i.scenario];
  const row = await one(`UPDATE incidents SET status='CONTAINED', contained_at=now(), timeline = timeline || $2::jsonb WHERE id=$1 RETURNING *`, [i.id, JSON.stringify([step('contained', note)])]);
  await audit(req, 'incident.contain', 'incident', i.id);
  res.json({ data: row });
}));

router.post('/:id/resolve', requirePermission('incident:manage'), ah(async (req, res) => {
  const { rootCause } = parse(z.object({ rootCause: z.string().trim().min(10).max(2000) }), req.body);
  const i = await one(`SELECT * FROM incidents WHERE id=$1 AND tenant_id=$2`, [req.params.id, req.user.tenantId]);
  if (!i) throw notFound('Incident');
  if (i.status === 'RESOLVED') throw conflict('INVALID_TRANSITION', 'Incident already resolved');
  for (const f of SCENARIOS[i.scenario].flags) await setFlag(f, false);
  if (i.scenario === 'ai_provider_outage') await setFlag('ai.enabled', true);
  const row = await one(`UPDATE incidents SET status='RESOLVED', resolved_at=now(), contained_at=coalesce(contained_at, now()), root_cause=$2, timeline = timeline || $3::jsonb WHERE id=$1 RETURNING *`,
    [i.id, rootCause, JSON.stringify([step('recovered', 'Fault flags cleared; normal path restored'), step('resolved', rootCause)])]);
  await audit(req, 'incident.resolve', 'incident', i.id);
  res.json({ data: row });
}));
