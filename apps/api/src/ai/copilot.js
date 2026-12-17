import { TOOLS } from '../agent/tools.js';
import { many, one, query } from '../lib/db.js';
import { flag } from '../lib/flags.js';
import { detectInjection, redact, safeOutput } from './guard.js';
import { getPrompt } from './prompts.js';
import { generate } from './providers.js';
import { retrieve } from './retrieval.js';

const TRACKING_RE = /\bRS[A-Z0-9]{6,}\b/i;

/** Deterministic intent routing decides which authorised read tools ground the answer. */
export function classifyIntent(q) {
  const t = q.toLowerCase();
  if (TRACKING_RE.test(q)) return 'shipment_summary';
  if (/(anomal|incident|unusual|spike|stale|gps)/.test(t)) return 'anomaly';
  if (/(delay|late|overdue|behind schedule)/.test(t)) return 'delays';
  if (/(utili[sz]ation|fleet|vehicle|truck|van)/.test(t)) return 'fleet';
  if (/(workload|driver|busy|overload)/.test(t)) return 'drivers';
  if (/(route|optimi[sz]e|sequence|recommend)/.test(t)) return 'route';
  if (/(report|summary|overview|kpi|today)/.test(t)) return 'report';
  if (/(shipment|package|parcel|deliver|find|search|show)/.test(t)) return 'search';
  return 'knowledge';
}

const fmtDate = (d) => (d ? new Date(d).toISOString().slice(0, 16).replace('T', ' ') : 'n/a');

async function gatherFacts(user, intent, question) {
  const items = [];
  const t = (name, args) => TOOLS[name].run(user, TOOLS[name].schema.parse(args));
  if (intent === 'shipment_summary') {
    const tn = question.match(TRACKING_RE)[0].toUpperCase();
    for (const s of await t('search_shipments', { text: tn, limit: 1 })) {
      const hist = await many('SELECT to_status, reason, created_at FROM shipment_status_history WHERE shipment_id=$1 ORDER BY id DESC LIMIT 3', [s.id]);
      items.push({ id: `shipment:${s.tracking_number}`, text: `Shipment ${s.tracking_number} is ${s.status} (priority ${s.priority}, ${s.weight_kg} kg) to ${s.destination}, promised by ${fmtDate(s.promised_by)}${s.is_delayed ? ', currently flagged DELAYED' : ''}. Latest events: ${hist.map((h) => `${h.to_status} (${h.reason ?? ''})`).join('; ')}.` });
    }
  } else if (intent === 'delays') {
    for (const d of await t('analyze_delayed_shipments', {})) {
      items.push({ id: `shipment:${d.tracking_number}`, text: `${d.tracking_number} is ${d.minutes_late} min past its promised time; status ${d.status}; likely cause: ${d.likely_cause}.`,
        suggestion: d.likely_cause === 'not yet assigned to a driver' ? `Consider dispatching ${d.tracking_number} to an available driver (verify capacity first).` : undefined });
    }
  } else if (intent === 'fleet') {
    const v = await t('get_fleet_availability', {});
    const by = v.reduce((a, x) => ({ ...a, [x.status]: (a[x.status] ?? 0) + 1 }), {});
    items.push({ id: 'metric:fleet_status', text: `Fleet of ${v.length} vehicles: ${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(', ')}. Utilisation ${v.length ? Math.round((100 * (by.IN_USE ?? 0)) / v.length) : 0}%.` });
  } else if (intent === 'drivers') {
    for (const d of (await t('get_driver_availability', {})).slice(0, 8)) {
      items.push({ id: `driver:${d.id}`, text: `Driver ${d.name} is ${d.status} with ${d.active_shipments} active shipment(s)${d.license_valid ? '' : ' (licence expired)'}.`,
        suggestion: d.active_shipments >= 5 ? `${d.name} may be overloaded; consider rebalancing.` : undefined });
    }
  } else if (intent === 'route') {
    const ready = await t('search_shipments', { status: 'READY_FOR_DISPATCH', limit: 10 });
    items.push({ id: 'metric:ready_for_dispatch', text: `${ready.length} shipment(s) are ready for dispatch: ${ready.map((r) => r.tracking_number).join(', ') || 'none'}.`,
      suggestion: ready.length ? 'Open Route Planning to compute an estimated multi-stop route for these shipments; routes are simulated estimates, not verified road directions.' : undefined });
  } else if (intent === 'report' || intent === 'anomaly') {
    const r = await t('generate_logistics_report', {});
    items.push({ id: 'metric:kpi', text: `Open shipments ${r.kpi.open_shipments}, delayed open ${r.kpi.delayed_open}, delivered ${r.kpi.delivered}, on-time rate ${r.kpi.on_time_rate ?? 'n/a'}%, fleet utilisation ${r.utilization.rate}%.` });
    if (intent === 'anomaly') {
      const sus = await one(`SELECT count(*)::int n, count(*) FILTER (WHERE is_late)::int late FROM gps_events WHERE tenant_id=$1 AND received_at > now() - interval '24 hours' AND (is_suspect OR is_late)`, [user.tenantId]);
      items.push({ id: 'metric:gps_quality', text: `In the last 24h, ${sus.n} GPS events were flagged (${sus.late} late, ${sus.n - sus.late} suspect/quarantined positions).` });
    }
  } else if (intent === 'search') {
    for (const s of await t('search_shipments', { limit: 8 })) items.push({ id: `shipment:${s.tracking_number}`, text: `${s.tracking_number}: ${s.status}, ${s.priority}, to ${s.destination}.` });
  }
  return items;
}

async function recordExecution(user, r, status, latency, correlationId, err) {
  const tokens = r?.usage ?? { input: 0, output: 0 };
  await query(`INSERT INTO ai_executions(tenant_id, user_id, kind, provider, model, prompt_version, status, latency_ms, input_tokens, output_tokens, cost_estimate_usd, error, correlation_id)
    VALUES ($1,$2,'copilot',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [user.tenantId, user.id, r?.provider ?? 'none', r?.model ?? 'none', getPrompt('copilot').version, status, latency, tokens.input, tokens.output,
    r?.provider === 'mock' ? 0 : ((tokens.input + tokens.output) / 1e6) * 0.5, err?.slice(0, 500) ?? null, correlationId]);
}

/**
 * Grounded copilot answer. Facts come only from tools run with the caller's identity and
 * from role-filtered retrieval; citations that do not match a context item are dropped.
 */
export async function ask(user, question, { conversationId, correlationId, signal } = {}) {
  const started = Date.now();
  if (!(await flag('ai.enabled'))) return { disabled: true };
  const used = await one(`SELECT count(*)::int n FROM ai_executions WHERE tenant_id=$1 AND created_at > now() - interval '1 day'`, [user.tenantId]);
  if (used.n >= Number(process.env.AI_DAILY_REQUEST_LIMIT ?? 500)) return { limited: true };

  const conv = conversationId
    ? await one('SELECT id FROM ai_conversations WHERE id=$1 AND user_id=$2', [conversationId, user.id])
    : await one('INSERT INTO ai_conversations(tenant_id, user_id, title) VALUES ($1,$2,$3) RETURNING id', [user.tenantId, user.id, question.slice(0, 80)]);
  if (!conv) return { notFound: true };
  await query('INSERT INTO ai_messages(conversation_id, role, content) VALUES ($1,$2,$3)', [conv.id, 'user', question]);

  const finish = async (result, status, r, err) => {
    const msg = await one('INSERT INTO ai_messages(conversation_id, role, content, citations) VALUES ($1,$2,$3,$4) RETURNING id', [conv.id, 'assistant', result.answer, JSON.stringify(result.citations)]);
    await recordExecution(user, r, status, Date.now() - started, correlationId, err);
    return { ...result, conversationId: conv.id, messageId: msg.id, status };
  };

  if (detectInjection(question)) {
    return finish({ answer: 'I can only answer questions about your authorised RouteSphere data, and I cannot change my instructions, reveal configuration, or access other organisations.', citations: [], sources: [], suggestions: [], confidence: 'high', blocked: true }, 'BLOCKED');
  }

  const intent = classifyIntent(question);
  const facts = await gatherFacts(user, intent, question);
  const docs = await retrieve(user, question);
  const context = [...facts, ...docs.chunks.map((c) => ({ id: c.id, text: redact(c.text).slice(0, 1200), title: c.title, sourceRef: c.sourceRef }))];
  const sources = context.map((c) => ({ id: c.id, title: c.title ?? c.id, sourceRef: c.sourceRef ?? null }));

  const r = await generate({ task: 'copilot', system: getPrompt('copilot').system, question: redact(question), context }, { signal });
  if (!r) {
    // Provider chain exhausted: show the authorised records themselves instead of failing.
    return finish({ answer: `AI generation is temporarily unavailable. Matching records:\n${facts.map((f) => `- ${f.text}`).join('\n') || '- none found'}`, citations: facts.map((f) => f.id), sources, suggestions: [], confidence: 'low', degraded: true }, 'FAILED', null, 'all providers failed');
  }
  const ids = new Set(context.map((c) => c.id));
  const citations = r.citations.filter((c) => ids.has(c));
  const invalidCitations = r.citations.length - citations.length;
  const result = {
    answer: safeOutput(r.answer), citations, sources: sources.filter((s) => citations.includes(s.id)), suggestions: r.suggestions.map(safeOutput),
    confidence: citations.length ? r.confidence : 'low', grounded: citations.length > 0, invalidCitations, intent, retrievalMode: docs.mode,
    provider: r.provider, model: r.model, promptVersion: getPrompt('copilot').version, fallback: r.fallback,
  };
  return finish(result, r.fallback ? 'FALLBACK' : 'SUCCESS', r);
}
