# ADR-0001: Parameterised SQL + SQL migrations instead of Prisma

**Status**: accepted · 2026-12-17

**Context**: The brief asked for Prisma; the handbook lets the learner choose and justify the ORM/query layer. Key
requirements need features Prisma models poorly: partial unique indexes (double-booking guard), `SELECT … FOR UPDATE
SKIP LOCKED` (outbox relay), pgvector columns and HNSW indexes, conditional upserts with row-value comparison (GPS
projection), and a schema shared with Python services. In the build environment Prisma's engine binaries could not be
downloaded, so Prisma code could not have been tested.

**Decision**: Use `pg` with parameterised queries and a ~40-line forward-only migrator (`src/lib/migrate.js`) applying
`migrations/*.sql` under an advisory lock. Domain modules act as repositories.

**Consequences**: + every concurrency guarantee is visible SQL; + one migration stream for Node and Python; + no binary
engine. − no generated types (Zod validates inputs instead); − hand-written SQL needs review (covered by tests).
Migrating to Prisma later is possible via `prisma db pull` on the existing schema.
