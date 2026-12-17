# Service boundaries and data ownership

| Service | Owns (writes) | Reads | Exposed to |
|---|---|---|---|
| **Express API** (`apps/api`) | tenants, users, RBAC tables, refresh tokens, warehouses, drivers, vehicles, fuel, maintenance, shipments, stops, status history, scans, assignments, route plans, delivery proofs, notifications, outbox, idempotency keys, audit, AI conversations/executions, agent runs/checkpoints/approvals, incidents, feature flags, document flags (revoke/delete) | everything in its tenant | browsers (via Next.js), Postman |
| **Worker** (same codebase) | notifications (status), outbox status, background_jobs, shipments.is_delayed | outbox, notifications | — |
| **Tracking & analytics** (`services/tracking`) | gps_events, vehicle_positions, documents + document_chunks (ingestion/re-index) | vehicles (tenant check) | API (service token), devices (ingest key) |
| **Routing** (`services/routing`) | nothing (stateless) | request payload only | API (service token) |
| **Next.js** (`apps/web`) | nothing | API only | browsers |

Rules
- No service caches another's authoritative data. The API asks tracking for positions; tracking never stores shipments.
- Schema changes go through one migration stream (`apps/api/migrations`), applied by the API migrator; Python tests apply the same files.
- Inter-service calls use timeouts and bounded retries only when safe (GET or Idempotency-Key) — see `apps/api/src/integrations/httpClient.js`.
