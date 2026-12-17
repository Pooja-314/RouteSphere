# AI architecture

| Component | File | Notes |
|---|---|---|
| Provider abstraction | `apps/api/src/ai/providers.js` | `mock` (deterministic) and `openai-compatible` (`AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`, server-side only). Timeout (`AI_TIMEOUT_MS`), bounded retries with backoff (`AI_MAX_RETRIES`), JSON response format, Zod output validation, fallback chain → mock → `null` (caller degrades) |
| Prompt registry | `apps/api/prompts/*.json`, `registry.json` | Versioned prompts with changelog; active version per prompt, overridable by `AI_PROMPT_<NAME>` for rollback |
| Copilot | `apps/api/src/ai/copilot.js` | Intent routing → authorised read tools + RAG → context items with ids → generate → citation validation → persistence |
| Guards | `apps/api/src/ai/guard.js` | Injection detection (input), instruction stripping (retrieved docs), redaction, output sanitising |
| Retrieval | `apps/api/src/ai/retrieval.js` + tracking `/v1/embeddings` | pgvector, role/tenant/deletion filters in SQL, keyword fallback |
| Knowledge pipeline | `services/tracking/app/knowledge.py` | See [../architecture/rag-architecture.md](../architecture/rag-architecture.md) |
| Agent | `apps/api/src/agent/*` | See [../architecture/agentic-workflow.md](../architecture/agentic-workflow.md) |
| API | `/api/v1/ai/*` | chat, SSE stream (cancel on disconnect), conversations, feedback/corrections, documents, search, agent runs/decisions |
| UI | `apps/web/src/app/(app)/assistant`, `agents` | streaming, stop button, history, sources, grounded/fallback badges, suggestions box, thumbs + correction |

## Request flow
1. `ai.enabled` flag and tenant daily budget checked (`AI_DISABLED` / `AI_BUDGET_EXCEEDED`).
2. Injection heuristics → `BLOCKED` answer (recorded, no model call).
3. Intent → read tools executed **as the caller** (customers/drivers cannot call AI at all: `ai:use`).
4. Retrieval (role + tenant filtered) → sanitised + redacted chunks.
5. Provider generates `{answer, citations, confidence, suggestions}`; invalid citations are dropped and counted; with no valid citation the answer is marked `grounded:false, confidence:low`.
6. `ai_executions` stores provider, model, prompt version, status, latency, token counts, cost estimate, correlation id — never prompts or secrets.

## Observability
`GET /api/v1/analytics/ai-usage`: requests, failures, fallbacks, blocked, avg/p95 latency, tokens, cost (24h), tool
outcomes. Incident drill `ai_provider_outage` exercises detection → containment (`ai.enabled=false`) → recovery.

## Disabling AI
Set flag `ai.enabled=false` (Settings page). Every AI endpoint returns `503 AI_DISABLED`; all business workflows keep working (tested).
