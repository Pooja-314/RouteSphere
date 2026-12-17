# Assessment 03 — Logistics database

## Implemented functionality
PostgreSQL schema covering tenants, RBAC, drivers, vehicles, warehouses, shipments, stops, status history, assignments + history, route plans/stops, GPS events + latest positions, delivery proofs, maintenance, fuel, notifications, outbox, idempotency, audit, background jobs, AI conversations/executions, agent runs/checkpoints/tool calls/approvals, documents/chunks (pgvector), incidents, feature flags. FKs, CHECKs, unique and partial unique indexes, measured indexes, transactions, forward-only migrations, synthetic two-tenant seed.

## Relevant source files
- `apps/api/migrations/001_init.sql`
- `apps/api/src/lib/migrate.js`
- `apps/api/src/seed.js`
- `docs/architecture/database-design.md`
- `docs/architecture/er-diagram.md`

## Acceptance criteria
- [x] Double booking impossible at DB level
- [x] Every GPS event preserved once; projection monotonic
- [x] Multi-step writes are atomic
- [x] Migrations re-runnable

## Automated tests
- `apps/api/tests/dispatch.test.js (race)`
- `services/tracking/tests/test_tracking.py`
- `CI migration-twice step`
- `scripts/restore-verify.sh`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
npm run migrate && npm run seed; psql \d+ shipments; run the concurrency test.

## AI & agentic extension
AI-ready data model: documents (tenant, access_roles, source_ref, version, content_hash, retention, deleted/revoked) and document_chunks (vector(256), embedding_model, HNSW). Ingestion, chunking, embeddings, similarity + metadata filtering, re-indexing; tests prove other-tenant, wrong-role, deleted and revoked content is never returned.

## Known limitations
- Prisma replaced by SQL migrations (ADR-0001)
- Single migration file (greenfield)
