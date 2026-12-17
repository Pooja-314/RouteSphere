# Database design

Source of truth: [`apps/api/migrations/001_init.sql`](../../apps/api/migrations/001_init.sql). Forward-only migrations are
applied by `src/lib/migrate.js` (advisory lock, one transaction per file, `schema_migrations` ledger). CI applies them
twice to prove re-runs are no-ops.

## Modelling choices
- **Tenancy**: every business table carries `tenant_id` (FK `tenants`). Queries always filter by the caller's tenant.
- **Enums** for lifecycle states (`shipment_status`, `assignment_status`, …); transitions are enforced in code and recorded in history tables.
- **Optimistic concurrency** on `shipments.version`; **pessimistic** row locks for assignment.
- **Double-booking guard**: partial unique indexes `one_active_assignment_per_driver/vehicle … WHERE status IN ('ASSIGNED','IN_PROGRESS')`.
- **GPS**: `gps_events.event_id` unique (idempotency); `vehicle_positions` is a projection keyed by vehicle; all events retained.
- **Outbox**: `outbox_events` partial index on `PENDING` for the relay; `notifications.dedupe_key` unique.
- **Idempotency**: `idempotency_keys (user_id, key)` with request hash and stored response.
- **Proof of delivery**: stored as `bytea` with SHA-256 and sniffed MIME (free-tier hosts have ephemeral disks — ADR-0004).
- **RAG**: `documents` (access roles, version, content hash, retention, revoked/deleted) and `document_chunks` (`vector(256)`, HNSW cosine index, embedding model name).
- **Audit**: `audit_logs` with request id for correlation.

## Indexes (measured query patterns)
| Index | Serves |
|---|---|
| `shipments_tenant_status_idx (tenant_id, status, created_at DESC)` | list/filter shipments, dispatch board |
| `shipments_customer_idx` | customer visibility |
| `shipments_delay_scan_idx (promised_by) WHERE open AND NOT is_delayed` | delay detector scans only candidates |
| `gps_events_vehicle_time_idx (vehicle_id, event_time DESC)` | history, ETA speed sampling |
| `outbox_pending_idx WHERE status='PENDING'` | relay |
| `document_chunks_embedding_idx USING hnsw` | vector search |

## Transactions
| Operation | Boundary |
|---|---|
| Create shipment | shipment + stops + history + outbox + audit |
| Status change / cancel | locked shipment + history + outbox (+ assignment start) |
| Assign | driver, vehicle, shipments locks + assignment + history + statuses + outbox + audit |
| Deliver | proof + DELIVERED transition + stops + assignment completion + audit |
| Agent execute | assignment creation **and** the agent's `execution` marker in one transaction |
| GPS ingest (tracking) | event insert + projection upsert per event |

Backups: see [../operations/backup-restore.md](../operations/backup-restore.md).
