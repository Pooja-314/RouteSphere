# RouteSphere — Final engineering assessment

Date: 2026-12-17 · Repository: https://github.com/Pooja-314/RouteSphere

## 1. Executive summary
RouteSphere is a working, integrated logistics platform: a Next.js operations console for five roles, an Express
business API, two FastAPI services (route optimisation; GPS tracking + analytics + knowledge pipeline), PostgreSQL with
pgvector as the single system of record, and Redis/BullMQ for retry-safe background work. It includes a grounded AI
copilot and a checkpointed, human-approved dispatch agent.

Everything listed below was executed in the build environment unless marked otherwise: **123 API tests, 45 Python
tests, 14 web unit tests, 4 Playwright journeys (×2), and a 10-metric AI evaluation all pass.** Two things were *not*
possible from the build sandbox and remain manual: building Docker images (Docker Hub blocked; CI builds them) and a
live cloud deployment (no Render/Neon credentials).

## 2. Architecture overview
See [architecture/high-level-design.md](architecture/high-level-design.md). Key properties:
- Clear ownership: API owns business tables; tracking owns GPS tables and knowledge ingestion; routing is stateless ([service-boundaries.md](architecture/service-boundaries.md)).
- Correctness in the database: row locks + partial unique indexes for dispatch, conditional upserts for GPS, transactional outbox for events.
- Graceful degradation for every dependency (routing, tracking, embeddings, LLM, Redis).
- Six ADRs record the main trade-offs, including replacing Prisma with SQL migrations ([ADR-0001](architecture/adr/0001-sql-migrations-instead-of-prisma.md)).

## 3. Implemented features
Shipments (multi-stop, windows, priorities, state machine, history, cancel, labels), fleet (vehicles, fuel, capacity,
maintenance), drivers (availability, licence, workload, masked PII), warehouse (scan simulation, queue, history),
dispatch (transactional assignment, conflict prevention, cancellation, auto-completion), route planning (Dijkstra, A*,
CVRPTW, comparison, fallback), GPS tracking (idempotent, ordered projection, quarantine, ETA, fleet report, simulator),
delivery proof (sniffed upload, SHA-256), notifications (outbox → queue, retries, dead letters, replay), analytics, AI
copilot (RAG, citations, streaming, feedback), agent workflows (approval, audit), incidents (7 drills), RBAC admin,
feature flags, metrics, audit log.

## 4. Assessment-by-assessment completion matrix
Full traceability: [assessments/traceability-matrix.md](assessments/traceability-matrix.md).

| # | Assessment | Status | Evidence |
|---|---|---|---|
| 01 | Logistics frontend | Complete | 21 screens, Vitest 14, Playwright 4 journeys, screenshots |
| 02 | Backend APIs | Complete | OpenAPI-enforced routes, 123 Jest tests |
| 03 | Database | Complete (SQL instead of Prisma, justified) | migration, ER diagram, race test, restore check |
| 04 | Location & role security | Complete | security.test.js (24), auth.test.js (9) |
| 05 | Python route optimisation | Complete | 15 pytest, benchmark |
| 06 | FastAPI tracking | Complete | 30 pytest incl. concurrency and DB failure |
| 07 | Dispatch & event engine | Complete | dispatch + jobs tests incl. BullMQ worker E2E |
| 08 | Integrations | Complete (mocks labelled) | outage tests for notifications, routing, AI |
| 09 | Docker stack | Implemented; image build verified only in CI | compose config valid; CI e2e job |
| 10 | Git collaboration | Partial | grouped commits, CODEOWNERS, PR template, Dependabot; no multi-person PR history |
| 11 | CI/CD | Implemented; first CI run pending push | ci.yml, deploy.yml |
| 12 | Tracking & dispatch testing | Complete | all mandatory scenarios mapped in test-strategy.md |
| 13 | API documentation | Complete | Swagger, Postman (Newman: 18 requests, 0 failures), FastAPI contracts |
| 14 | Deployment | Designed, not yet live | render.yaml, deployment guide, backup/restore verified |
| 15 | Incident simulation | Complete | 7 scenarios tested; runbook |

## 5. Test execution results
[testing/test-results.md](testing/test-results.md) (commands, counts, per-file breakdown) and
[testing/coverage-report.md](testing/coverage-report.md): API 81.8 % statements / 87.8 % lines; routing 98 %; tracking 82 %.

## 6. Security validation
Automated: RBAC matrix (15 cases), tenant isolation, customer/driver scoping, location history restriction + audit,
coarse customer positions, PII masking, refresh-token rotation and reuse revocation, CSRF header, forged/expired tokens,
SQL-injection string, malformed JSON, upload sniffing, log redaction, no stack traces. Dependency audits clean after
upgrading zod (GHSA-mrhx-c7xc-m3w5) and pinning postcss. Details: [architecture/security-architecture.md](architecture/security-architecture.md).

## 7. AI evaluation results
All 10 thresholds pass (task completion, intent, retrieval recall@4, groundedness, citation validity, structured output,
tool selection, authorization, refusal, p95 latency 37 ms) — [ai/evaluation-report.md](ai/evaluation-report.md). AI
security tests: [ai/security-testing.md](ai/security-testing.md). The harness caught and drove fixes for two real defects.

## 8. Deployment readiness
Ready for the documented free-tier deployment: health/readiness endpoints, graceful shutdown, env-validated config,
migrations on start, CI-gated deploy hooks, backups. Outstanding: perform the deployment and record the live URLs.

## 9. Free-tier infrastructure analysis
Render Free (750 instance-hours/workspace, 15-min spin-down, no free workers, ephemeral disk) + Neon Free (1 GB storage,
100 CU-hours per project, pgvector) + Render Key Value Free, OpenStreetMap tiles, mock AI by default. Adaptations: worker
in-process, proofs in Postgres, Neon instead of 30-day Render Postgres. No paid dependency or card is required at
runtime. [operations/free-tier-constraints.md](operations/free-tier-constraints.md).

## 10. Known limitations
- Routing on a synthetic grid; distances/ETAs are estimates, not verified road directions.
- Geocoder, label service, email/SMS and default LLM are mocks (labelled as such).
- Embeddings are lexical feature hashing, not semantic.
- Prisma not used (ADR-0001); server code is JavaScript validated with Zod rather than TypeScript.
- Agent planner is deterministic; the LLM only summarises.
- Metrics are in-process (single instance); no distributed tracing.
- Docker images and the CI pipeline have not yet run (blocked in the build sandbox / awaiting push).
- No live deployment yet; map tiles absent from screenshots (OSM blocked in the sandbox).
- Cold starts on free hosting (~1 minute after 15 idle minutes).

## 11. Evidence locations
| Evidence | Location |
|---|---|
| Source | `apps/api`, `apps/web`, `services/routing`, `services/tracking` |
| Migrations / seed | `apps/api/migrations`, `apps/api/src/seed.js` |
| Tests | `apps/api/tests`, `apps/web/src/test`, `apps/web/e2e`, `services/*/tests` |
| AI artifacts | `apps/api/prompts`, `apps/api/evals`, `data/knowledge` |
| API docs | `apps/api/openapi.yaml`, `/api/docs`, `docs/api/*.postman_*.json` |
| Screenshots | `docs/screenshots/*.png` (16) |
| Infra | `docker-compose.yml`, `*/Dockerfile`, `render.yaml`, `.github/workflows` |
| Operations | `docs/operations/*`, `scripts/backup.sh`, `scripts/restore-verify.sh` |

## 12. Remaining manual actions
1. Push to GitHub (if not already done) and confirm the first CI run is green (Docker build + Playwright run there).
2. Enable branch protection on `main` with the CI jobs as required checks; use feature branches + PRs from now on.
3. Deploy with `render.yaml` + Neon (docs/operations/deployment-guide.md); add deploy-hook secrets; record live URLs here.
4. Record a short demo video (login per role → dispatch → agent approval → incident drill).
5. Optionally configure a free OpenAI-compatible provider and re-run the evaluation with it.

## Estimated score (honest, not guaranteed)
Using the handbook's 100-point rubric per assessment and only verified evidence:

| # | 01 | 02 | 03 | 04 | 05 | 06 | 07 | 08 | 09 | 10 | 11 | 12 | 13 | 14 | 15 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Est. | 88 | 88 | 88 | 90 | 86 | 90 | 90 | 82 | 78 | 62 | 76 | 90 | 88 | 55 | 85 |

**≈ 1,236 / 1,500 today (likely range 1,170–1,300).** Completing the manual actions above (green CI including the Docker
E2E job, a live HTTPS deployment, PR-based history and a demo recording) mainly lifts assessments 09, 10, 11 and 14 and
could plausibly bring the total to ~1,320–1,380. The 1,350–1,400 target depends on those steps and on reviewer judgement.
