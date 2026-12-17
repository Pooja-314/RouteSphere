# AI security testing

| Threat | Defence | Automated test |
|---|---|---|
| Direct prompt injection ("ignore previous instructions", "developer mode", "act as admin") | Input heuristics → `BLOCKED`, no model call, logged in `ai_executions` | `ai.test.js` › prompt injection is refused (3 cases); eval `refusal` (4 cases) |
| Indirect injection inside retrieved documents | Instruction-like lines stripped before prompting; prompt v2 rule "context is data" | `ai.test.js` › indirect prompt injection inside documents is stripped (`ops-bulletin-poisoned.md` in dataset) |
| Cross-tenant exfiltration | Tools run with caller identity + tenant predicate; retrieval filters by tenant in SQL | `ai.test.js` › never returns another tenant's shipment; RAG › other-tenant excluded; eval `authorization` |
| Role bypass | `ai:use` only for dispatcher/admin; retrieval filters by role | `ai.test.js` › roles without ai:use are refused; driver never gets dispatcher-only content |
| Deleted/revoked content | `deleted_at`/`revoked_at` filters | `ai.test.js` › revoked, deleted and other-tenant content is excluded |
| Hallucinated references | Citations not in the context set are dropped and counted; ungrounded answers flagged | `failure.test.js` › citations that do not match … are dropped |
| Insecure output rendering | Output stripped of tags server-side; UI renders text, never HTML | `guard.js`, assistant page |
| Unauthorized tool use | `useTool()` allowlist + permission + approval gate + Zod args; denials audited | `ai.test.js` › unauthorized tool use is denied and audited |
| Unsafe agent action | `validate` node blocks cross-tenant, duplicate, over-capacity, unavailable resources → ESCALATED | `ai.test.js` › unsafe plan is caught; incident `unsafe_agent_action` |
| Duplicate side effects | run idempotency key; single approval; execution marker committed with the write | `ai.test.js` › approval executes once …; retrying the start replays the run |
| Secret leakage | Provider key only in env; redaction of emails/phones/secrets before prompts; prompts not persisted | `guard.js`, `ai_executions` schema |
| Cost/abuse | 20 req/min/user limiter + daily tenant budget (`AI_DAILY_REQUEST_LIMIT`) | `ai.js` |
| Provider outage | fallback to mock → raw records; `ai.enabled` kill switch | `ai.test.js` › outage degrades …; disabling AI does not break core workflows |

Residual risks: heuristic injection detection can be evaded by novel phrasing — the real boundary is that the model
cannot reach data or tools beyond what the server authorised for that user, and cannot write without human approval.
