# Low-level design

## Express API (`apps/api/src`)
| Path | Responsibility |
|---|---|
| `app.js` / `server.js` | Middleware chain (request id → helmet → CORS → JSON → cookies → rate limit → auth), routers, graceful shutdown |
| `middleware/core.js` | Request ids + latency metrics, JWT auth, DB-backed RBAC (`requirePermission`), error envelope |
| `domain/stateMachines.js` | Shipment and assignment transition tables; statuses each role may set |
| `domain/shipments.js` | `shipmentScope()` (tenant/customer/driver SQL predicate), `transitionShipment()` (optimistic version check + history + outbox) |
| `domain/dispatch.js` | `createAssignment()` (lock order driver→vehicle→shipments, capacity, partial-unique guard), completion, cancellation |
| `modules/*.js` | Controllers per resource (validation with Zod, then domain calls). Prisma-style repositories were not added: parameterised SQL in the module is the repository (ADR-0001) |
| `lib/idempotency.js` | Stores the first response per (user, key); replays or rejects mismatches; 5xx frees the key |
| `jobs/processors.js` / `worker.js` | Outbox relay (`FOR UPDATE SKIP LOCKED`), notification send, dead-lettering, replay, delay detection |
| `ai/*` | Prompt registry, guards, providers (+fallback), retrieval, copilot |
| `agent/*` | Tool registry, state-machine orchestrator with checkpoints and approvals |
| `integrations/*` | HTTP client with timeouts/retries, mock geocoder, mock label service, mock notifier, service clients |

## Request lifecycle — create assignment
1. `requestId` → `authenticate` → `requirePermission('dispatch:assign')` → `idempotent(required)`.
2. Zod validation → `tx()` opens a transaction.
3. `SELECT … FOR UPDATE` driver, vehicle, then shipments ordered by id (deadlock-free ordering).
4. Business checks: tenant, availability, licence, readiness, capacity.
5. `INSERT dispatch_assignments` inside a SAVEPOINT; a `23505` on the partial unique index maps to `409 DOUBLE_BOOKING`.
6. Shipments → `ASSIGNED` via `transitionShipment` (history + outbox), driver `ON_DUTY`, vehicle `IN_USE`, outbox `assignment.created`, audit row.
7. Commit; the idempotency record stores the 201 response.

## Tracking service (`services/tracking/app`)
- `gps.py`: validation → `INSERT … ON CONFLICT (event_id) DO NOTHING` → late/suspect classification against the locked projection → conditional upsert `WHERE (old.event_time, old.event_id) < (new.event_time, new.event_id)`.
- `main.py`: FastAPI app, auth dependencies, per-event batch results, 503 on DB unavailability, structured logs without coordinates.
- `knowledge.py`: pipeline (see [rag-architecture.md](rag-architecture.md)); `embeddings.py`: 256-d feature hashing.

## Routing service (`services/routing/app`)
- `graph.py`: 26×26 synthetic grid over the tricity, arterial vs local speeds, deterministic closures; Dijkstra O((V+E) log V), A* with admissible haversine heuristic.
- `vrp.py`: cost matrix via n+1 Dijkstra runs; cheapest feasible insertion ordered by window end; 2-opt per route preserving feasibility.

## Frontend (`apps/web/src`)
- `lib/api.ts`: fetch wrapper (Bearer token in memory, single-flight refresh on 401, error type with request id, SSE reader).
- `components/app-shell.tsx` + `nav.ts`: permission-driven navigation; pages under `app/(app)/*` use TanStack Query.
- Forms: React Hook Form + Zod schemas mirroring server rules (`lib/schemas.ts`).
