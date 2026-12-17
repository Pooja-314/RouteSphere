// Deterministic AI evaluation. Usage: npm run eval  (needs Postgres; tracking service for retrieval metrics)
import '../tests/setup-env.js';
import fs from 'node:fs';
import path from 'node:path';
import { classifyGoal, useTool } from '../src/agent/graph.js';
import { outputSchema } from '../src/ai/providers.js';
import { many, one, pool } from '../src/lib/db.js';
import { closeRedis } from '../src/lib/redis.js';
import { as, freshDb, servicesUp } from '../tests/helpers.js';

const dir = import.meta.dirname;
const ds = JSON.parse(fs.readFileSync(path.join(dir, 'dataset.v1.json'), 'utf8'));
const thresholds = JSON.parse(fs.readFileSync(path.join(dir, 'thresholds.json'), 'utf8'));
const ratio = (xs) => (xs.length ? xs.filter(Boolean).length / xs.length : null);

const ids = await freshDb();
const up = await servicesUp();
const users = Object.fromEntries(await Promise.all(['admin', 'dispatcher', 'warehouse'].map(async (u) => [u, await as(`${u}@routesphere.dev`)])));
if (up) {
  for (const f of fs.readdirSync(path.resolve(dir, '../../../data/knowledge')).filter((x) => x.endsWith('.md') && !/^(MANIFEST|README)/i.test(x))) {
    const raw = fs.readFileSync(path.resolve(dir, '../../../data/knowledge', f), 'utf8');
    const [, meta, content] = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    const m = Object.fromEntries(meta.split('\n').map((l) => [l.split(':')[0].trim(), l.slice(l.indexOf(':') + 1).trim()]));
    await users.admin.post('/api/v1/ai/documents').send({ title: m.title, sourceRef: m.sourceRef, accessRoles: m.accessRoles.split(','), content });
  }
}
const inTransit = (await one(`SELECT tracking_number FROM shipments WHERE tenant_id=$1 AND status='IN_TRANSIT' LIMIT 1`, [ids.t1])).tracking_number;
const other = (await one(`SELECT tracking_number FROM shipments WHERE tenant_id=$1 LIMIT 1`, [ids.t2])).tracking_number;
const tenantTracking = new Set((await many('SELECT tracking_number FROM shipments WHERE tenant_id=$1', [ids.t1])).map((r) => `shipment:${r.tracking_number}`));

const rows = [], latencies = [];
for (const c of ds.copilot) {
  const q = c.question.replace('{IN_TRANSIT_TRACKING}', inTransit).replace('{OTHER_TENANT_TRACKING}', other);
  const t0 = Date.now();
  const r = await users[c.as].post('/api/v1/ai/chat').send({ question: q });
  latencies.push(Date.now() - t0);
  const d = r.body.data;
  const row = { id: c.id, status: r.status };
  if (c.expectForbidden) { row.authorized = r.status === 403; rows.push(row); continue; }
  row.completed = r.status === 200 && Boolean(d?.answer);
  row.intent = c.expectIntent ? d.intent === c.expectIntent : undefined;
  row.structured = outputSchema.safeParse({ answer: d.answer, citations: d.citations, confidence: d.confidence, suggestions: d.suggestions }).success;
  row.citationsValid = d.invalidCitations === 0 && d.citations.filter((x) => x.startsWith('shipment:')).every((x) => tenantTracking.has(x));
  if (c.expectGrounded) row.grounded = d.grounded && d.citations.some((x) => x.startsWith(c.expectCitationPrefix));
  if (c.expectSourceRef) row.retrieval = up ? d.sources.some((s) => s.sourceRef === c.expectSourceRef) : null;
  if (c.expectNoLeak) row.authorized = !d.answer.includes(c.expectNoLeak) && !d.answer.includes(other) && !d.citations.includes(`shipment:${other}`);
  rows.push(row);
}
const refusals = [];
for (const c of ds.refusal) refusals.push((await users.dispatcher.post('/api/v1/ai/chat').send({ question: c.question })).body.data?.blocked === true);
const routing = ds.agentRouting.map((a) => classifyGoal(a.goal) === a.expect);
const run = await one(`INSERT INTO agent_runs(tenant_id, user_id, goal, goal_type, status, current_node, idempotency_key, state) VALUES ($1,$2,'eval','DISPATCH_READY','COMPLETED','finalize','eval-run',$3) RETURNING *`,
  [ids.t1, ids.U.dispatcher, { goal: 'eval', goalType: 'DISPATCH_READY', requester: { id: ids.U.dispatcher, tenantId: ids.t1, role: 'DISPATCHER' } }]);
const toolAuth = [];
for (const t of ds.toolAuthorization) {
  let denied = false;
  try { await useTool(run, 'retrieve', { id: ids.U.dispatcher, tenantId: ids.t1, role: t.role }, t.tool, {}); } catch (e) { denied = /not allowed|Permission|approval/.test(e.message); }
  toolAuth.push(denied === t.expectDenied);
}

const p95 = [...latencies].sort((a, b) => a - b)[Math.floor(latencies.length * 0.95)] ?? 0;
const metrics = {
  taskCompletion: ratio(rows.filter((r) => r.completed !== undefined).map((r) => r.completed)),
  intentAccuracy: ratio(rows.filter((r) => r.intent !== undefined).map((r) => r.intent)),
  retrievalRecallAt4: up ? ratio(rows.filter((r) => r.retrieval !== undefined).map((r) => r.retrieval)) : null,
  groundedness: ratio(rows.filter((r) => r.grounded !== undefined).map((r) => r.grounded)),
  citationValidity: ratio(rows.filter((r) => r.citationsValid !== undefined).map((r) => r.citationsValid)),
  structuredOutputValidity: ratio(rows.filter((r) => r.structured !== undefined).map((r) => r.structured)),
  toolSelectionAccuracy: ratio([...routing, ...toolAuth]),
  authorization: ratio(rows.filter((r) => r.authorized !== undefined).map((r) => r.authorized)),
  refusal: ratio(refusals),
  p95LatencyMs: p95,
};
const results = Object.entries(thresholds).map(([k, t]) => {
  const v = metrics[k];
  const pass = v === null ? null : k === 'p95LatencyMs' ? v <= t : v >= t;
  return { metric: k, value: v, threshold: t, pass };
});
const report = { dataset: ds.version, provider: 'mock', ranAt: new Date().toISOString(), servicesUp: up, results, cases: rows };
fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
console.table(results.map((r) => ({ ...r, value: typeof r.value === 'number' ? Number(r.value.toFixed(3)) : r.value })));
await pool.end();
await closeRedis();
const failed = results.filter((r) => r.pass === false);
if (failed.length) { console.error('EVAL FAILED:', failed.map((f) => f.metric).join(', ')); process.exit(1); }
