import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { ask } from '../ai/copilot.js';
import { retrieve } from '../ai/retrieval.js';
import { decide, startRun } from '../agent/graph.js';
import { tracking } from '../integrations/services.js';
import { audit } from '../lib/audit.js';
import { many, one } from '../lib/db.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { ah, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/core.js';

export const router = express.Router();
const aiLimit = rateLimit({ windowMs: 60_000, limit: 20, keyGenerator: (req) => req.user.id, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many AI requests; try again in a minute', requestId: req.id } }) });

const askSchema = z.object({ question: z.string().trim().min(2).max(1000), conversationId: z.string().uuid().optional() });

function unwrap(r) {
  if (r.disabled) throw new AppError(503, 'AI_DISABLED', 'The AI copilot is disabled. All other features remain available.');
  if (r.limited) throw new AppError(429, 'AI_BUDGET_EXCEEDED', 'Daily AI request budget reached for your organisation.');
  if (r.notFound) throw notFound('Conversation');
  return r;
}

router.post('/chat', requirePermission('ai:use'), aiLimit, ah(async (req, res) => {
  const b = parse(askSchema, req.body);
  res.json({ data: unwrap(await ask(req.user, b.question, { conversationId: b.conversationId, correlationId: req.id })) });
}));

// Progressive response over SSE. The answer is validated (schema + citations) before any
// text is streamed, then sent in chunks; closing the connection cancels generation.
router.post('/chat/stream', requirePermission('ai:use'), aiLimit, ah(async (req, res) => {
  const b = parse(askSchema, req.body);
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send('status', { stage: 'retrieving' });
  try {
    const r = unwrap(await ask(req.user, b.question, { conversationId: b.conversationId, correlationId: req.id, signal: ac.signal }));
    const words = r.answer.split(/(\s+)/);
    for (let i = 0; i < words.length && !ac.signal.aborted; i += 6) {
      send('token', { text: words.slice(i, i + 6).join('') });
      await new Promise((ok) => setTimeout(ok, 15));
    }
    const { answer: _omit, ...meta } = r;
    send('done', meta);
  } catch (e) {
    if (!e.cancelled) send('error', { code: e.code ?? 'AI_ERROR', message: e.status ? e.message : 'AI request failed' });
  }
  res.end();
}));

router.get('/conversations', requirePermission('ai:use'), ah(async (req, res) => {
  res.json({ data: await many('SELECT id, title, created_at FROM ai_conversations WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30', [req.user.id]) });
}));
router.get('/conversations/:id', requirePermission('ai:use'), ah(async (req, res) => {
  const c = await one('SELECT id, title FROM ai_conversations WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!c) throw notFound('Conversation');
  res.json({ data: { ...c, messages: await many('SELECT id, role, content, citations, feedback, correction, created_at FROM ai_messages WHERE conversation_id=$1 ORDER BY created_at', [c.id]) } });
}));
router.post('/messages/:id/feedback', requirePermission('ai:use'), ah(async (req, res) => {
  const b = parse(z.object({ feedback: z.union([z.literal(1), z.literal(-1)]), correction: z.string().trim().max(1000).optional() }), req.body);
  const m = await one(`UPDATE ai_messages m SET feedback=$3, correction=$4 FROM ai_conversations c WHERE m.id=$1 AND c.id=m.conversation_id AND c.user_id=$2 AND m.role='assistant' RETURNING m.id`, [req.params.id, req.user.id, b.feedback, b.correction ?? null]);
  if (!m) throw notFound('Message');
  res.json({ data: m });
}));

// Knowledge base (RAG)
router.get('/documents', requirePermission('ai:manage'), ah(async (req, res) => {
  res.json({ data: await many(`SELECT d.id, d.title, d.source, d.source_ref, d.access_roles, d.version, d.deleted_at, d.revoked_at, d.retention_until, d.updated_at, (SELECT count(*)::int FROM document_chunks c WHERE c.document_id=d.id) AS chunks
    FROM documents d WHERE d.tenant_id=$1 ORDER BY d.updated_at DESC`, [req.user.tenantId]) });
}));
router.post('/documents', requirePermission('ai:manage'), ah(async (req, res) => {
  const b = parse(z.object({ title: z.string().trim().min(3).max(200), sourceRef: z.string().trim().regex(/^[\w./:-]{3,120}$/), content: z.string().min(20).max(100_000),
    accessRoles: z.array(z.enum(['FLEET_ADMIN', 'DISPATCHER', 'DRIVER', 'WAREHOUSE_OPERATOR', 'CUSTOMER'])).min(1) }), req.body);
  const out = await tracking.ingestDocument({ tenantId: req.user.tenantId, source: 'upload', ...b });
  await audit(req, 'ai.document_ingest', 'document', out.documentId, { sourceRef: b.sourceRef, status: out.status });
  res.status(201).json({ data: out });
}));
router.post('/documents/:id/:action(revoke|delete)', requirePermission('ai:manage'), ah(async (req, res) => {
  const col = req.params.action === 'revoke' ? 'revoked_at' : 'deleted_at';
  const d = await one(`UPDATE documents SET ${col}=now(), updated_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING id`, [req.params.id, req.user.tenantId]);
  if (!d) throw notFound('Document');
  await audit(req, `ai.document_${req.params.action}`, 'document', d.id);
  res.json({ data: d });
}));
router.get('/search', requirePermission('ai:use'), ah(async (req, res) => {
  const { q } = parse(z.object({ q: z.string().trim().min(2).max(300) }), req.query);
  res.json({ data: await retrieve(req.user, q, 5) });
}));

// Agent workflows
router.post('/agent/runs', requirePermission('agent:run'), aiLimit, ah(async (req, res) => {
  const key = req.get('idempotency-key');
  if (!key || !/^[\w.:-]{8,100}$/.test(key)) throw badRequest('Idempotency-Key header is required');
  const b = parse(z.object({ goal: z.string().trim().min(5).max(500), goalType: z.enum(['DISPATCH_READY', 'DELAY_ANALYSIS', 'DAILY_REPORT']).optional() }), req.body);
  const r = await startRun(req.user, { ...b, idempotencyKey: key });
  if (r.error) throw badRequest(r.error);
  await audit(req, 'agent.run_start', 'agent_run', r.run.id, { goalType: r.run.goal_type, replay: Boolean(r.replay) });
  res.status(r.replay ? 200 : 201).json({ data: r.run });
}));
router.get('/agent/runs', requirePermission('agent:run'), ah(async (req, res) => {
  res.json({ data: await many(`SELECT r.id, r.goal, r.goal_type, r.status, r.current_node, r.steps, r.error, r.created_at, r.updated_at, u.name AS requested_by
    FROM agent_runs r JOIN users u ON u.id=r.user_id WHERE r.tenant_id=$1 ORDER BY r.created_at DESC LIMIT 50`, [req.user.tenantId]) });
}));
router.get('/agent/runs/:id', requirePermission('agent:run'), ah(async (req, res) => {
  const r = await one('SELECT * FROM agent_runs WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenantId]);
  if (!r) throw notFound('Agent run');
  const [checkpoints, toolCalls, approvals] = await Promise.all([
    many('SELECT step, node, created_at FROM agent_checkpoints WHERE run_id=$1 ORDER BY step', [r.id]),
    many('SELECT tool, args, outcome, detail, created_at FROM agent_tool_calls WHERE run_id=$1 ORDER BY id', [r.id]),
    many('SELECT a.id, a.action, a.proposal, a.status, a.reason, a.decided_at, u.name AS decided_by FROM human_approvals a LEFT JOIN users u ON u.id=a.decided_by WHERE run_id=$1 ORDER BY a.created_at', [r.id]),
  ]);
  res.json({ data: { ...r, checkpoints, toolCalls, approvals } });
}));
router.post('/agent/runs/:id/decision', requirePermission('agent:approve'), ah(async (req, res) => {
  const b = parse(z.object({ decision: z.enum(['APPROVED', 'REJECTED']), reason: z.string().trim().max(300).optional() }), req.body);
  const r = await decide(req.params.id, req.user, b.decision, b.reason);
  if (!r) throw notFound('Agent run');
  await audit(req, 'agent.decision', 'agent_run', r.id, { decision: b.decision });
  res.json({ data: r });
}));

