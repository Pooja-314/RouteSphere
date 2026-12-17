# API design

- **Express**: `/api/v1/*`, documented in [`apps/api/openapi.yaml`](../../apps/api/openapi.yaml) and served at `/api/docs` (Swagger UI) and `/api/openapi.json`. A test (`tests/openapi.test.js`) fails if any Express route is undocumented.
- **Postman**: [`docs/api/RouteSphere.postman_collection.json`](../api/RouteSphere.postman_collection.json) + environment, generated from the spec by `npm run postman` (82 requests, 16 folders; the login request stores the token).
- **FastAPI**: each service publishes its own OpenAPI at `/docs` and `/openapi.json` (contracts below).

## Conventions
| Concern | Rule |
|---|---|
| Envelope | `{ data, meta? }`; errors `{ error: { code, message, details?, requestId } }` |
| Pagination | `page`, `pageSize ≤ 100` → `meta { page, pageSize, total, totalPages }` |
| Filtering/sorting | explicit query params; `sort=field:dir` from a whitelist (others → 400) |
| Request ids | `X-Request-Id` accepted/echoed; stored in audit logs and AI executions |
| Idempotency | `Idempotency-Key` on creates; mandatory for assignments and agent runs |
| Rate limits | login 20/min/IP (configurable), auth 120/min, API 300/min, AI 20/min/user |
| Scope errors | out-of-scope resources return 404, not 403 |

## Error codes
`VALIDATION_ERROR, MALFORMED_JSON, INVALID_REFERENCE, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, INVALID_TRANSITION,
STALE_VERSION, CAPACITY_EXCEEDED, DOUBLE_BOOKING, DRIVER_UNAVAILABLE, VEHICLE_UNAVAILABLE, LICENSE_EXPIRED,
SHIPMENT_NOT_READY, SHIPMENT_IN_TRANSIT, USE_DISPATCH_CANCEL, ALREADY_DELIVERED, INVALID_SCAN, VEHICLE_IN_USE,
ODOMETER_DECREASE, IDEMPOTENCY_MISMATCH, IDEMPOTENCY_IN_PROGRESS, FILE_TOO_LARGE, UNSUPPORTED_FILE, RATE_LIMITED,
AI_DISABLED, AI_BUDGET_EXCEEDED, UPSTREAM_REJECTED, DEPENDENCY_UNAVAILABLE, INTERNAL_ERROR`.

## FastAPI contracts

### Routing service (stateless, `X-Service-Token`)
| Method | Path | Body → Response |
|---|---|---|
| POST | `/v1/routes/optimize` | `{depot, vehicles[{id,capacityKg}], stops[{id,lat,lng,demandKg,windowStart?,windowEnd?,serviceMin}], objective, departAt}` → `{algorithm, isEstimated, routes[{vehicleId, sequence[{stopId,eta,distanceFromPrevKm}], loadKg, totalDistanceKm, totalDurationMin, geometry}], unassigned[{stopId, reason: CAPACITY\|TIME_WINDOW}], warnings}` |
| POST | `/v1/routes/shortest-path` | `{from, to, algorithm: astar\|dijkstra, weight: km\|minutes}` → `{cost, nodesExpanded, runtimeMs, geometry}` |
| POST | `/v1/routes/compare` | `{from, to}` → `{dijkstra, astar, sameCost, straightLineKm}` |
| GET | `/health`, `/ready` | liveness / readiness |
Validation errors: `422 {detail:{code:"VALIDATION_ERROR", errors[]}}`; auth: `401`.

### Tracking & analytics service
| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/v1/events` | `X-Ingest-Key` or `X-Service-Token` | Batch ≤500; per-event `accepted / duplicate / late / quarantined / rejected(+reason)` |
| GET | `/v1/tenants/{t}/positions` | service | latest projection + `is_stale` |
| GET | `/v1/tenants/{t}/vehicles/{v}/position` | service | 404 if no fix |
| GET | `/v1/tenants/{t}/vehicles/{v}/history?hours&includeSuspect` | service | ordered by `(event_time, event_id)` |
| GET | `/v1/tenants/{t}/vehicles/{v}/eta?lat&lng` | service | `{distanceKm, etaMinutes, arrivalAt, confidence, isEstimate:true}` |
| GET | `/v1/tenants/{t}/fleet-report` | service | per-vehicle events, late/suspect counts, p95 ingest lag |
| POST | `/v1/embeddings` | service | `{texts[]}` → 256-d vectors, model `hash-256-v1` |
| POST | `/v1/knowledge/documents` | service | ingest/re-index → `created / unchanged / reindexed` |
| GET | `/health`, `/ready`, `/metrics` | –, –, service | DB-aware readiness |
