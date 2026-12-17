# RouteSphere

**Fleet, shipment, dispatch and real-time delivery tracking platform**, with an auditable AI copilot and a human-approved dispatch agent.

Next.js · Express · FastAPI × 2 · PostgreSQL + pgvector · Redis/BullMQ · Docker · GitHub Actions. Every external dependency has a free or mocked option.

![Dashboard](docs/screenshots/dashboard.png)

## What is in the box

| Area | Highlights |
|---|---|
| Shipments | Multi-stop shipments, delivery windows, priorities, explicit state machine, status history, cancellation, labels (mock), customer tracking |
| Dispatch | Transactional assignment with row locks and partial unique indexes (no double booking), capacity and licence checks, mandatory idempotency keys, cancellation that releases resources |
| Tracking | GPS ingestion that is idempotent, keeps late/out-of-order events in history, never regresses the latest position, quarantines impossible jumps; ETA; fleet GPS quality report; GPS simulator |
| Routing | Dijkstra, A*, capacitated VRP with time windows (insertion + 2-opt) on a synthetic Chandigarh road graph; benchmark; degraded fallback planner |
| Warehouse | Intake / sorted / loaded scans (idempotent), dispatch-preparation queue, activity history |
| Delivery | Proof-of-delivery upload with content sniffing, SHA-256, recipient, assignment auto-completion |
| Events | Transactional outbox → BullMQ notifications with retries, dead letters, replay; delayed-shipment detector |
| Security | JWT + rotating refresh tokens with reuse detection, RBAC from the database, resource scoping (drivers, customers), tenant isolation, rate limits, audit log, log redaction, location minimisation |
| AI | Grounded copilot (citations validated against authorised context), prompt registry with versions, provider abstraction + deterministic mock, pgvector RAG with role/tenant filters, prompt-injection defences, SSE streaming, feedback |
| Agent | Checkpointed state-machine agent (authorize → retrieve → analyze → plan → validate → approval → execute → verify), tool allowlists, human approval, idempotent execution, escalation |
| Ops | Health/readiness, metrics, feature flags, incident simulator (7 scenarios), Docker Compose, CI, Render + Neon free-tier blueprint |

## Quick start (Docker)

```bash
cp .env.example .env            # optional: defaults are fine for local use
docker compose up --build       # first run builds 4 images
# open http://localhost:3000  — API docs: http://localhost:4000/api/docs
```

Compose runs Postgres (pgvector), Redis, a one-shot `migrate` (migrations + synthetic seed), a one-shot `knowledge` job (embeds the sample SOP dataset), the routing and tracking services, the API, the worker and the web app.

**Demo accounts** (synthetic data, password `Demo@12345`):

| Role | Email |
|---|---|
| Fleet administrator | admin@routesphere.dev |
| Dispatcher | dispatcher@routesphere.dev |
| Driver (active trip) | driver@routesphere.dev |
| Warehouse operator | warehouse@routesphere.dev |
| Customer | customer@routesphere.dev |
| Other tenant (isolation demo) | admin@northwind.dev |

Live GPS demo: `cd services/tracking && INGEST_KEY=local-ingest-key-change-me python -m app.simulator --url http://localhost:8002 --tenant <tenant id> --vehicle <vehicle id>` (ids from `GET /api/v1/fleet/vehicles`). The simulator deliberately injects duplicate, late and impossible events.

## Local development without Docker

Requirements: Node 22, Python 3.12+, PostgreSQL 16 with the `vector` extension, Redis 7.

```bash
# database
createdb routesphere
cd apps/api && npm ci && cp ../../.env.example .env   # edit DATABASE_URL etc.
npm run migrate && npm run seed
# services (two terminals)
cd services/routing  && pip install -r requirements.txt && SERVICE_TOKEN=... uvicorn app.main:app --port 8001
cd services/tracking && pip install -r requirements.txt && SERVICE_TOKEN=... DATABASE_URL=postgresql://... uvicorn app.main:app --port 8002
cd services/tracking && DATABASE_URL=postgresql://... python -m app.knowledge ingest --dir ../../data/knowledge
# api + worker
cd apps/api && npm start            # RUN_WORKER_IN_API=true to run the worker in-process
# web
cd apps/web && npm ci && API_URL=http://localhost:4000 npm run dev
```

## Tests

```bash
cd apps/api && npm test            # 123 Jest/Supertest tests (needs Postgres, Redis; Python services for integration cases)
cd apps/api && npm run eval        # deterministic AI evaluation with published thresholds
cd apps/web && npm test            # Vitest + React Testing Library
cd apps/web && npx playwright test e2e/journeys.spec.ts   # against a running stack
cd services/routing && pytest      # 15 tests  (python bench.py for the benchmark)
cd services/tracking && pytest     # 30 tests (needs Postgres)
```

Results from the last local run are in [docs/testing/test-results.md](docs/testing/test-results.md).

## Repository layout

```
apps/api        Express API, worker, migrations, seed, prompts, evals, OpenAPI
apps/web        Next.js App Router UI, Vitest tests, Playwright E2E
services/routing   FastAPI route optimisation (stateless)
services/tracking  FastAPI GPS tracking, ETA, fleet reporting, embeddings, knowledge pipeline
data/knowledge  Synthetic SOP dataset (v1) for RAG
docs/           Architecture, assessments 01–15, AI, operations, testing, API collection
```

## Documentation

- Final report: [docs/FINAL_ENGINEERING_ASSESSMENT.md](docs/FINAL_ENGINEERING_ASSESSMENT.md)
- Assessment traceability: [docs/assessments/traceability-matrix.md](docs/assessments/traceability-matrix.md)
- Architecture: [docs/architecture/](docs/architecture/high-level-design.md) · ADRs in [docs/architecture/adr](docs/architecture/adr)
- API: Swagger UI at `/api/docs`, [openapi.yaml](apps/api/openapi.yaml), [Postman collection](docs/api/RouteSphere.postman_collection.json), FastAPI contracts at `/docs` on each Python service ([docs/architecture/api-design.md](docs/architecture/api-design.md))
- Deployment (free tier): [docs/operations/deployment-guide.md](docs/operations/deployment-guide.md)

## Honest limitations

Routing uses a synthetic road graph (estimates, not directions). Geocoding, labels, email/SMS and the default AI model are **mocks**, clearly labelled in the API and UI. Embeddings are lexical feature hashing, not a neural model. Full list: [FINAL_ENGINEERING_ASSESSMENT.md §10](docs/FINAL_ENGINEERING_ASSESSMENT.md#10-known-limitations).
