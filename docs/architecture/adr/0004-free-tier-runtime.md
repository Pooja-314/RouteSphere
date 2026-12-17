# ADR-0004: Free-tier runtime adaptations

**Decision**: Render Free web services for web, API, routing and tracking; Neon Free for Postgres/pgvector; Render Key
Value Free for BullMQ; worker runs inside the API (`RUN_WORKER_IN_API=true`); proof files in Postgres; mock AI by default.

**Why**: Render has no free background workers and free disks are ephemeral; Render free Postgres expires after 30 days
while Neon Free does not; Upstash's free command quota is easily consumed by BullMQ polling. **Trade-off**: cold starts and
worker pauses while the API sleeps. Logical service boundaries and the local Docker architecture are unchanged.
