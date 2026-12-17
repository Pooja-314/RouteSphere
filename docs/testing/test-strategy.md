# Test strategy

| Layer | Tooling | Location | Runs against |
|---|---|---|---|
| Frontend components & forms | Vitest + React Testing Library + user-event | `apps/web/src/test` | jsdom |
| API unit/integration/security/failure | Jest + Supertest | `apps/api/tests` | real Postgres + Redis; Python services for integration cases |
| Python services | pytest + FastAPI TestClient (HTTPX) | `services/*/tests` | routing in-process; tracking against real Postgres |
| AI evaluation | custom deterministic harness | `apps/api/evals` | seeded data + real knowledge pipeline, mock provider |
| End-to-end | Playwright | `apps/web/e2e` | full stack (Docker Compose in CI) |
| Contract | OpenAPI route-coverage test | `apps/api/tests/openapi.test.js` | Express router vs `openapi.yaml` |

Principles: tests use the real database (no SQL mocks) because the guarantees live in SQL (locks, partial indexes,
conditional upserts); external providers are replaced by deterministic mocks; every test file re-seeds its own data.

## Mandatory scenarios → tests
| Scenario | Test |
|---|---|
| Successful shipment creation | `shipments.test.js` › dispatcher creates a multi-stop shipment…; Playwright › dispatcher creates a shipment end to end |
| Invalid shipment creation | `shipments.test.js` › rejects invalid shipment (8 cases); `shipment-form.test.tsx` |
| Concurrent driver assignment | `dispatch.test.js` › concurrent assignment of the same driver: exactly one wins |
| Vehicle capacity exceeded | `dispatch.test.js` › vehicle capacity exceeded…; `test_routing.py` › capacity split / unassigned |
| Duplicate GPS events | `test_tracking.py` › test_duplicate_event_is_idempotent |
| Out-of-order GPS events | `test_tracking.py` › out_of_order…, equal_timestamps…, concurrent_ingestion… |
| Invalid GPS coordinates | `test_tracking.py` › invalid_events_rejected (9 cases) |
| Delayed delivery detection | `jobs.test.js` › flags overdue shipments once…; delayed events notify… |
| Notification retry | `jobs.test.js` › provider outage … dead letter … replay; BullMQ worker failure path |
| Unauthorized shipment access | `shipments.test.js` › 404 for another customer's shipment; `security.test.js` › tenant isolation |
| Customer visibility restrictions | `shipments.test.js` › customers only see their own; `security.test.js` › coarse position; Playwright customer journey |
| AI provider outage | `ai.test.js` › outage degrades…; incident `ai_provider_outage` |
| Prompt injection | `ai.test.js` › refused (3) + indirect injection stripped; eval refusal |
| Unauthorized agent tool invocation | `ai.test.js` › unauthorized tool use is denied and audited |
| Human approval rejection | `ai.test.js` › rejection ends the run without side effects |
| Agent retry idempotency | `ai.test.js` › retrying the start replays; approval executes once |
| Database failure | `failure.test.js` › readiness not_ready, safe 500; `test_tracking.py` › database_failure_returns_503 |
| Background worker failure | `jobs.test.js` › worker failure path: retries then dead-letters |
| Tracking service failure | `security.test.js` / `operations.test.js` (degraded path when tracking is down), `test_tracking.py` DB failure |
