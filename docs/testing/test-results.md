# Test results

All numbers below come from runs executed in the build environment on **2026-12-17** (Postgres 16 + pgvector 0.8,
Redis 7, Node 22.23, Python 3.13). CI re-runs everything on GitHub Actions; its results are not included here because
the repository had not run CI yet at the time of writing.

| Suite | Command | Result |
|---|---|---|
| API (Jest + Supertest) | `cd apps/api && npm test` | **123 / 123 passed** (9 files, ~13 s) |
| AI evaluation | `cd apps/api && npm run eval` | **10 / 10 thresholds passed** ([report](../ai/evaluation-report.md)) |
| Web unit (Vitest + RTL) | `cd apps/web && npm test` | **14 / 14 passed** (4 files) |
| Web E2E (Playwright, local Chrome) | `PW_CHANNEL=chrome npx playwright test e2e/journeys.spec.ts --repeat-each 2` | **8 / 8 passed** (4 journeys × 2) |
| Routing (pytest) | `cd services/routing && pytest` | **15 / 15 passed** |
| Tracking (pytest, real Postgres) | `cd services/tracking && pytest` | **30 / 30 passed** |
| Lint / types | `eslint` (api, web), `tsc --noEmit`, `ruff` | clean |
| Web production build | `next build` | success (24 routes) |
| Dependency audit | `npm audit --omit=dev --audit-level=high` (api, web) | 0 vulnerabilities (after upgrading zod to v4 and pinning postcss) |
| Migrations | apply twice | second run reports "up to date" |
| Backup/restore | `scripts/backup.sh` + `restore-verify.sh` | row counts match |

## API suite breakdown
| File | Tests | Focus |
|---|---|---|
| auth.test.js | 9 | login, refresh rotation + reuse detection, CSRF header, logout, deactivation, token forgery/expiry, headers |
| shipments.test.js | 24 | creation (valid/invalid), idempotency, filters/sorting/pagination, SQLi string, visibility, scans, state machine, optimistic concurrency, cancel, label |
| dispatch.test.js | 11 | idempotency requirement, capacity, availability, concurrency race, retry replay, cancel, driver scoping, proof upload sniffing, completion |
| security.test.js | 24 | RBAC matrix (15), tenant isolation, location privacy, masking, error/log hygiene |
| jobs.test.js | 6 | outbox relay idempotency, sweeper, delay detection, retries/dead letter/replay, BullMQ worker E2E |
| ai.test.js | 24 | grounded answers, tenant leak, injection, roles, outage, kill switch, feedback, SSE, RAG filters, re-index, agent approval/rejection/idempotency/escalation/tool denial |
| operations.test.js | 21 | routing + fallback, tracking via API, fleet/maintenance/drivers, analytics, notifications, 7 incident drills, metrics |
| failure.test.js | 2 | invalid citation dropping (stub provider), database failure |
| openapi.test.js | 2 | every route documented; contract essentials |

## Not executed in the build environment
- **Docker image builds / `docker compose up`**: Docker Hub was unreachable from the build sandbox. Compose was validated with
  `docker compose config`; the CI `e2e` job builds all images and runs Playwright against the stack.
- **Map tiles**: OpenStreetMap was unreachable, so screenshots show grey map backgrounds (markers and routes still render).
- **Hosted LLM**: only the deterministic mock provider was exercised.
