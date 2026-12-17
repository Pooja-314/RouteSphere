import { z } from 'zod';
import { generate } from '../ai/providers.js';
import { getPrompt } from '../ai/prompts.js';
import { many, one, query, tx } from '../lib/db.js';
import { flag } from '../lib/flags.js';
import { logger } from '../lib/logger.js';
import { permissionsFor } from '../middleware/core.js';
import { TOOLS } from './tools.js';

/**
 * Bounded, checkpointed agent workflow (LangGraph-style state machine, implemented directly
 * so the graph, persistence and permissions are explicit and testable without extra deps).
 *
 *   authorize -> retrieve -> analyze -> plan -> validate -+-> await_approval -> execute -> verify -> finalize
 *                                                      |                 \-> (rejected) finalize
 *                                                      +-> finalize (read-only goals)
 *   any node failure -> escalate
 */
export const MAX_STEPS = 15;

export const GOALS = {
  DISPATCH_READY: { tools: ['search_shipments', 'get_fleet_availability', 'get_driver_availability', 'calculate_optimal_route', 'create_dispatch_proposal', 'approve_dispatch'], consequential: true },
  DELAY_ANALYSIS: { tools: ['analyze_delayed_shipments', 'get_driver_availability'], consequential: false },
  DAILY_REPORT: { tools: ['generate_logistics_report', 'analyze_delayed_shipments'], consequential: false },
};

export function classifyGoal(text) {
  const t = text.toLowerCase();
  if (/(dispatch|assign|allocate|book)/.test(t)) return 'DISPATCH_READY';
  if (/(delay|late|overdue|behind)/.test(t)) return 'DELAY_ANALYSIS';
  if (/(report|summary|overview|kpi)/.test(t)) return 'DAILY_REPORT';
  return null;
}

export const StateSchema = z.object({
  goal: z.string(),
  goalType: z.enum(['DISPATCH_READY', 'DELAY_ANALYSIS', 'DAILY_REPORT']),
  requester: z.object({ id: z.string(), tenantId: z.string(), role: z.string(), driverId: z.string().nullable().optional() }),
  context: z.record(z.string(), z.any()).default({}),
  analysis: z.record(z.string(), z.any()).optional(),
  plan: z.object({ steps: z.array(z.string()), proposal: z.any().optional() }).optional(),
  validation: z.object({ ok: z.boolean(), issues: z.array(z.string()), warnings: z.array(z.string()) }).optional(),
  approval: z.object({ id: z.string(), status: z.string(), decidedBy: z.string().optional(), reason: z.string().optional() }).optional(),
  execution: z.object({ assignmentId: z.string(), executedAt: z.string() }).optional(),
  verification: z.object({ ok: z.boolean(), detail: z.string() }).optional(),
  summary: z.string().optional(),
  outcome: z.string().optional(),
});

class ToolDenied extends Error {}

export async function useTool(run, node, user, name, args, db) {
  const tool = TOOLS[name];
  const log = (outcome, detail) => query('INSERT INTO agent_tool_calls(run_id, tool, args, outcome, detail) VALUES ($1,$2,$3,$4,$5)', [run.id, name, args ?? {}, outcome, detail ?? null]);
  if (!tool || !GOALS[run.state.goalType].tools.includes(name)) { await log('DENIED', 'tool not in allowlist for goal'); throw new ToolDenied(`Tool ${name} is not allowed for this workflow`); }
  if (!(await permissionsFor(user.role)).has(tool.permission)) { await log('DENIED', `missing ${tool.permission}`); throw new ToolDenied(`Permission ${tool.permission} required for ${name}`); }
  if (tool.kind === 'write' && (node !== 'execute' || run.state.approval?.status !== 'APPROVED')) { await log('DENIED', 'write tool outside approved execute step'); throw new ToolDenied('Write tools require human approval'); }
  const parsed = tool.schema.safeParse(args ?? {});
  if (!parsed.success) { await log('INVALID', parsed.error.issues.map((i) => i.message).join('; ')); throw new ToolDenied(`Invalid arguments for ${name}`); }
  try {
    const out = await tool.run(user, parsed.data, db);
    await log('OK');
    return out;
  } catch (e) {
    await log('ERROR', e.message?.slice(0, 300));
    throw e;
  }
}

const NODES = {
  async authorize(run, s) {
    const perms = await permissionsFor(s.requester.role);
    if (!perms.has('agent:run')) throw new ToolDenied('agent:run permission required');
    const missing = GOALS[s.goalType].tools.filter((t) => TOOLS[t].kind === 'read' && !perms.has(TOOLS[t].permission));
    if (missing.length) throw new ToolDenied(`Missing permissions for tools: ${missing.join(', ')}`);
    return 'retrieve';
  },
  async retrieve(run, s) {
    const u = s.requester;
    if (s.goalType === 'DISPATCH_READY') {
      s.context.ready = await useTool(run, 'retrieve', u, 'search_shipments', { status: 'READY_FOR_DISPATCH', limit: 25 });
      s.context.vehicles = await useTool(run, 'retrieve', u, 'get_fleet_availability', {});
      s.context.drivers = await useTool(run, 'retrieve', u, 'get_driver_availability', {});
      s.context.depot = await one('SELECT id, code FROM warehouses WHERE tenant_id=$1 ORDER BY code LIMIT 1', [u.tenantId]);
    } else if (s.goalType === 'DELAY_ANALYSIS') {
      s.context.delayed = await useTool(run, 'retrieve', u, 'analyze_delayed_shipments', {});
      s.context.drivers = await useTool(run, 'retrieve', u, 'get_driver_availability', {});
    } else {
      s.context.report = await useTool(run, 'retrieve', u, 'generate_logistics_report', {});
      s.context.delayed = await useTool(run, 'retrieve', u, 'analyze_delayed_shipments', {});
    }
    return 'analyze';
  },
  async analyze(run, s) {
    const c = s.context;
    if (s.goalType === 'DISPATCH_READY') {
      s.analysis = { readyCount: c.ready.length, availableVehicles: c.vehicles.filter((v) => v.status === 'AVAILABLE').length, availableDrivers: c.drivers.filter((d) => d.status === 'AVAILABLE' && d.license_valid).length };
    } else if (s.goalType === 'DELAY_ANALYSIS') {
      const causes = {};
      for (const d of c.delayed) causes[d.likely_cause] = (causes[d.likely_cause] ?? 0) + 1;
      s.analysis = { delayedCount: c.delayed.length, causes, idleDrivers: c.drivers.filter((d) => d.status === 'AVAILABLE').length };
    } else {
      s.analysis = { kpi: c.report.kpi, utilization: c.report.utilization, delayedCount: c.delayed.length };
    }
    return 'plan';
  },
  async plan(run, s) {
    if (s.goalType !== 'DISPATCH_READY') {
      s.plan = { steps: ['Summarise findings for the dispatcher (read-only, no actions taken)'] };
      return 'validate';
    }
    const { ready, vehicles, drivers } = s.context;
    const vehicle = vehicles.find((v) => v.status === 'AVAILABLE');
    const driver = drivers.find((d) => d.status === 'AVAILABLE' && d.license_valid);
    if (!ready.length || !vehicle || !driver) {
      s.plan = { steps: ['Nothing to dispatch: need a ready shipment, an available vehicle and an available driver'] };
      return 'validate';
    }
    // Greedy fill by priority/promised time up to capacity (deterministic and explainable).
    let load = 0;
    const picked = [];
    for (const sh of ready) if (load + Number(sh.weight_kg) <= Number(vehicle.capacity_kg)) { picked.push(sh.id); load += Number(sh.weight_kg); }
    let proposal = { driverId: driver.id, vehicleId: vehicle.id, shipmentIds: picked };
    if (await flag('agent.inject_unsafe_proposal')) {
      // Incident simulation: an unsafe plan (every ready shipment, ignoring capacity) must be caught by validate.
      proposal = { ...proposal, shipmentIds: ready.map((r) => r.id).concat(ready.map((r) => r.id)).slice(0, 50) };
    }
    s.plan = { steps: [`Assign ${proposal.shipmentIds.length} shipment(s) to ${driver.name} on ${vehicle.plate}`, 'Calculate estimated route', 'Request human approval', 'Create assignment', 'Verify shipments are ASSIGNED'], proposal };
    return 'validate';
  },
  async validate(run, s) {
    const issues = [], warnings = [];
    const p = s.plan.proposal;
    if (p) {
      const check = await useTool(run, 'validate', s.requester, 'create_dispatch_proposal', { ...p, shipmentIds: [...new Set(p.shipmentIds)] });
      if (new Set(p.shipmentIds).size !== p.shipmentIds.length) issues.push('Proposal contains duplicate shipments');
      if (check.crossTenant) issues.push('Proposal references records outside your organisation');
      if (!check.allReady) issues.push('Not every shipment is READY_FOR_DISPATCH');
      if (!check.driverAvailable) issues.push('Driver is not available');
      if (!check.vehicleAvailable) issues.push('Vehicle is not available');
      if (check.totalWeightKg > check.capacityKg) issues.push(`Load ${check.totalWeightKg} kg exceeds capacity ${check.capacityKg} kg`);
      s.plan.proposal = { ...p, shipmentIds: [...new Set(p.shipmentIds)], plate: check.plate, driverName: check.driverName, totalWeightKg: check.totalWeightKg, capacityKg: check.capacityKg, trackingNumbers: check.trackingNumbers };
      if (!issues.length && s.context.depot) {
        try {
          s.plan.proposal.route = await useTool(run, 'validate', s.requester, 'calculate_optimal_route', { shipmentIds: s.plan.proposal.shipmentIds, vehicleId: p.vehicleId, depotWarehouseId: s.context.depot.id });
        } catch { warnings.push('Route estimate unavailable (routing service down); approval can proceed without it'); }
      }
    }
    s.validation = { ok: issues.length === 0, issues, warnings };
    if (!s.validation.ok) return 'escalate';
    return p ? 'await_approval' : 'finalize';
  },
  async await_approval(run, s) {
    const p = s.plan.proposal;
    const summary = await generate({ task: 'agent-summary', system: getPrompt('agent-summary').system, question: 'Summarise the plan',
      context: [{ id: 'plan', text: `Assign ${p.trackingNumbers.join(', ')} (${p.totalWeightKg} kg of ${p.capacityKg} kg) to ${p.driverName} on ${p.plate}${p.route ? `, estimated ${p.route.totalDistanceKm} km` : ''}.` }] });
    s.summary = summary?.answer ?? `Assign ${p.trackingNumbers.length} shipment(s) to ${p.driverName} on ${p.plate}.`;
    const a = await one(`INSERT INTO human_approvals(run_id, action, proposal) VALUES ($1,'approve_dispatch',$2)
      ON CONFLICT (run_id) WHERE status='PENDING' DO UPDATE SET proposal=EXCLUDED.proposal RETURNING id, status`, [run.id, p]);
    s.approval = { id: a.id, status: 'PENDING' };
    return 'PAUSE';
  },
  async execute(run, s, approver) {
    if (s.execution) return 'verify'; // retry after a crash: the write already committed with the state
    if (s.approval?.status !== 'APPROVED') throw new ToolDenied('Execution requires an approved proposal');
    const p = s.plan.proposal;
    await tx(async (db) => {
      const a = await useTool(run, 'execute', approver, 'approve_dispatch', { driverId: p.driverId, vehicleId: p.vehicleId, shipmentIds: p.shipmentIds }, db);
      s.execution = { assignmentId: a.id, executedAt: new Date().toISOString() };
      // Persist the execution marker in the same transaction as the assignment so a retry can never book twice.
      await db.query('UPDATE agent_runs SET state=$2, updated_at=now() WHERE id=$1', [run.id, s]);
    });
    return 'verify';
  },
  async verify(run, s) {
    const rows = await many('SELECT status FROM shipments WHERE assignment_id=$1', [s.execution.assignmentId]);
    const ok = rows.length === s.plan.proposal.shipmentIds.length && rows.every((r) => r.status === 'ASSIGNED');
    s.verification = { ok, detail: `${rows.length} shipment(s) linked to assignment, statuses: ${[...new Set(rows.map((r) => r.status))].join(', ')}` };
    return ok ? 'finalize' : 'escalate';
  },
  async finalize(run, s) {
    if (s.approval?.status === 'REJECTED') s.outcome = `Proposal rejected by approver${s.approval.reason ? `: ${s.approval.reason}` : ''}. No changes were made.`;
    else if (s.execution) s.outcome = `Assignment ${s.execution.assignmentId} created and verified.`;
    else if (s.goalType === 'DELAY_ANALYSIS') s.outcome = `${s.analysis.delayedCount} delayed shipment(s). Causes: ${Object.entries(s.analysis.causes).map(([k, v]) => `${v} ${k}`).join('; ') || 'none'}.`;
    else if (s.goalType === 'DAILY_REPORT') s.outcome = `Open shipments ${s.analysis.kpi.open_shipments}, delayed ${s.analysis.delayedCount}, on-time rate ${s.analysis.kpi.on_time_rate ?? 'n/a'}%, fleet utilisation ${s.analysis.utilization.rate}%.`;
    else s.outcome = s.plan?.steps?.[0] ?? 'Done';
    return 'END';
  },
};

const statusAfter = (next, s) => (next === 'PAUSE' ? 'AWAITING_APPROVAL' : next === 'END' ? (s.approval?.status === 'REJECTED' ? 'REJECTED' : 'COMPLETED') : next === 'ESCALATED' ? 'ESCALATED' : 'RUNNING');

/** Advance a run node by node, checkpointing after each, until it pauses or terminates. */
export async function advance(runId, approver) {
  for (;;) {
    const run = await one('SELECT * FROM agent_runs WHERE id=$1', [runId]);
    if (run.status !== 'RUNNING') return run;
    if (run.steps >= MAX_STEPS) {
      await query(`UPDATE agent_runs SET status='ESCALATED', error=$2, updated_at=now() WHERE id=$1`, [run.id, `Step budget of ${MAX_STEPS} exhausted`]);
      continue;
    }
    const s = StateSchema.parse(run.state);
    const node = run.current_node;
    let next, error = null;
    try {
      next = node === 'escalate' ? 'ESCALATED' : await NODES[node](run, s, approver ?? s.requester);
    } catch (e) {
      logger.warn({ runId, node, err: e.message }, 'agent node failed');
      error = e instanceof ToolDenied ? e.message : `Step ${node} failed: ${e.message}`;
      next = 'ESCALATED';
    }
    const status = statusAfter(next, s);
    const current = ['PAUSE', 'END', 'ESCALATED'].includes(next) ? (next === 'PAUSE' ? 'execute' : node) : next;
    await query('UPDATE agent_runs SET state=$2, current_node=$3, status=$4, steps=steps+1, error=coalesce($5, error), updated_at=now() WHERE id=$1', [run.id, s, current, status, error ?? (s.validation && !s.validation.ok ? s.validation.issues.join('; ') : null)]);
    await query('INSERT INTO agent_checkpoints(run_id, step, node, state) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [run.id, run.steps + 1, node, s]);
  }
}

export async function startRun(user, { goal, goalType, idempotencyKey }) {
  const type = goalType ?? classifyGoal(goal);
  if (!type) return { error: 'Could not map the request to a supported workflow (dispatch, delay analysis, report).' };
  const state = StateSchema.parse({ goal, goalType: type, requester: { id: user.id, tenantId: user.tenantId, role: user.role, driverId: user.driverId } });
  const row = await one(`INSERT INTO agent_runs(tenant_id, user_id, goal, goal_type, status, current_node, idempotency_key, state) VALUES ($1,$2,$3,$4,'RUNNING','authorize',$5,$6)
    ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING id`, [user.tenantId, user.id, goal, type, idempotencyKey, state]);
  if (!row) return { run: await one('SELECT * FROM agent_runs WHERE user_id=$1 AND idempotency_key=$2', [user.id, idempotencyKey]), replay: true };
  return { run: await advance(row.id) };
}

/** Record a human decision exactly once, then resume. */
export async function decide(runId, approver, decision, reason) {
  const run = await one('SELECT * FROM agent_runs WHERE id=$1 AND tenant_id=$2', [runId, approver.tenantId]);
  if (!run) return null;
  if (run.status !== 'AWAITING_APPROVAL') return run; // idempotent: repeated clicks are no-ops
  const ap = await one(`UPDATE human_approvals SET status=$2, decided_by=$3, decided_at=now(), reason=$4 WHERE run_id=$1 AND status='PENDING' RETURNING id`, [run.id, decision, approver.id, reason ?? null]);
  if (!ap) return one('SELECT * FROM agent_runs WHERE id=$1', [run.id]);
  const s = StateSchema.parse(run.state);
  s.approval = { id: ap.id, status: decision, decidedBy: approver.id, reason };
  const nextNode = decision === 'APPROVED' ? 'execute' : 'finalize';
  await query(`UPDATE agent_runs SET state=$2, current_node=$3, status='RUNNING', updated_at=now() WHERE id=$1`, [run.id, s, nextNode]);
  return advance(run.id, approver);
}
